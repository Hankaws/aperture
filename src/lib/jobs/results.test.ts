import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { prepareMemoryContext } from "../agent/memory-receipt.ts";
import { openText, sealText } from "../security/at-rest.ts";
import type { AgentResult } from "../agent/types.ts";
import { completeComposerJob, readJobMemoryReceipt } from "./results.server.ts";
import { jobMemoryReceipt } from "./memory-receipt.ts";
import type { Query } from "./retention.ts";

const projectId = "prj_first";
const note = {
  id: "c320ac01-1991-41d3-b085-449d08c35610",
  kind: "Decision" as const,
  text: "Private saved reference",
  enabled: true,
};
const receipt = prepareMemoryContext(
  { revision: 4, notes: [note] },
  projectId,
  "private task",
  "server",
).receipt;
const result: Extract<AgentResult, { ok: true }> = {
  ok: true,
  text: "Finished.",
  edits: [],
  traces: [],
  memoryReceipt: receipt,
};
const claim = {
  id: "job_first",
  userId: "owner",
  projectId,
  claimedAt: "2026-01-01T00:00:00.123456Z",
};

test("completed scheduled and manual jobs persist a sealed receipt atomically and only for the winning claim", async () => {
  const pg = new PGlite();
  const query: Query = async (text, params) =>
    (await pg.query<Record<string, unknown>>(text, params)).rows;
  try {
    await pg.exec(`create table user_jobs (
      id text primary key, user_id text not null, project_id text, status text not null,
      kind text not null, agent_id text, schedule_id text, job_claimed_at timestamptz,
      finished_at timestamptz, result_text text, result_edits text, payload text
    );
    insert into user_jobs values
      ('job_legacy','owner','prj_first','done','composer',null,null,null,null,'legacy','[]');`);
    const migration = await readFile(
      new URL("../../../migrations/0039_job_memory_receipts.sql", import.meta.url),
      "utf8",
    );
    await pg.exec(migration);
    await pg.exec(migration);
    const audit = await readFile(
      new URL("../../../migrations/0030_job_audit_events.sql", import.meta.url),
      "utf8",
    );
    await pg.exec(audit);
    const [legacy] = await query("select * from user_jobs where id='job_legacy'", []);
    assert.equal(legacy?.result_memory_receipt, null);
    const insert = async (
      id: string,
      pid: string | null,
      schedule: string | null,
      kind = "composer",
      agentId: string | null = null,
    ) => {
      await query(
        "insert into user_jobs (id,user_id,project_id,status,kind,agent_id,schedule_id,job_claimed_at,payload) values ($1,'owner',$2,'running',$3,$4,$5,$6::timestamptz,'the project')",
        [id, pid, kind, agentId, schedule, claim.claimedAt],
      );
    };
    await insert(claim.id, projectId, "schedule_1");
    assert.equal(await completeComposerJob(query, { ...claim, userId: "other" }, result), false);
    assert.equal(
      await completeComposerJob(query, { ...claim, projectId: "prj_other" }, result),
      false,
    );
    await query("update user_jobs set status='failed' where id=$1", [claim.id]);
    assert.equal(await completeComposerJob(query, claim, result), false);
    const newClaim = { ...claim, claimedAt: "2026-01-01T00:01:00.654321Z" };
    await query(
      "update user_jobs set status='running',job_claimed_at=$2::timestamptz where id=$1",
      [claim.id, newClaim.claimedAt],
    );
    assert.equal(await completeComposerJob(query, claim, result), false);
    const [unfinished] = await query("select payload from user_jobs where id=$1", [claim.id]);
    assert.equal(unfinished?.payload, "the project", "kept for Retry until the job is done");
    assert.equal(await completeComposerJob(query, newClaim, result), true);
    assert.equal(await completeComposerJob(query, newClaim, result), false);
    const [row] = await query("select * from user_jobs where id=$1", [claim.id]);
    assert.equal(row?.status, "done");
    assert.equal(row?.payload, null);
    assert.equal(openText(String(row?.result_text)), "Finished.");
    assert.equal(openText(String(row?.result_edits)), "[]");
    const stored = String(row?.result_memory_receipt);
    assert.doesNotMatch(stored, /Private saved reference|private task|prj_first|c320ac01/);
    assert.deepEqual(JSON.parse(openText(stored)), receipt);
    assert.deepEqual(
      readJobMemoryReceipt({
        status: "done",
        kind: "composer",
        agent_id: null,
        project_id: projectId,
        result_memory_receipt: stored,
      }),
      receipt,
    );
    const events = await query("select event from user_job_events where job_id=$1", [claim.id]);
    assert.equal(events.filter((e) => e.event === "completed").length, 1);
    await assert.rejects(query("update user_jobs set status='failed' where id=$1", [claim.id]));
    await insert("job_manual", projectId, null);
    assert.equal(await completeComposerJob(query, { ...claim, id: "job_manual" }, result), true);
    await insert("job_unassigned", null, null);
    assert.equal(
      await completeComposerJob(query, { ...claim, id: "job_unassigned", projectId: null }, result),
      true,
    );
    const [unassigned] = await query(
      "select result_memory_receipt from user_jobs where id='job_unassigned'",
      [],
    );
    assert.equal(unassigned?.result_memory_receipt, null);
    await insert("job_acp", projectId, null, "acp", "agent");
    assert.equal(await completeComposerJob(query, { ...claim, id: "job_acp" }, result), false);
    await insert("job_stopped", projectId, null);
    await query("update user_jobs set status='stopped' where id='job_stopped'", []);
    assert.equal(await completeComposerJob(query, { ...claim, id: "job_stopped" }, result), false);
    const [stopped] = await query(
      "select result_memory_receipt from user_jobs where id='job_stopped'",
      [],
    );
    assert.equal(stopped?.result_memory_receipt, null);
    await insert("job_missing", projectId, null);
    assert.equal(
      await completeComposerJob(
        query,
        { ...claim, id: "job_missing" },
        { ...result, memoryReceipt: undefined },
      ),
      true,
    );
    const [missing] = await query(
      "select result_memory_receipt from user_jobs where id='job_missing'",
      [],
    );
    assert.equal(missing?.result_memory_receipt, null);
  } finally {
    await pg.close();
  }
});

test("unreadable, foreign, local and non-completed receipts cannot surface as durable job metadata", () => {
  const row = {
    status: "done",
    kind: "composer",
    agent_id: null,
    project_id: projectId,
    result_memory_receipt: sealText(JSON.stringify(receipt)),
  };
  assert.deepEqual(readJobMemoryReceipt(row), receipt);
  for (const bad of [
    { ...row, status: "running" },
    { ...row, status: "failed" },
    { ...row, kind: "acp" },
    { ...row, agent_id: "external" },
    { ...row, project_id: "prj_other" },
    { ...row, project_id: null },
    { ...row, result_memory_receipt: null },
    { ...row, result_memory_receipt: "unsealed" },
    { ...row, result_memory_receipt: JSON.stringify(receipt) },
    { ...row, result_memory_receipt: sealText("invalid JSON") },
    { ...row, result_memory_receipt: sealText(JSON.stringify({ ...receipt, source: "local" })) },
    {
      ...row,
      result_memory_receipt: sealText(JSON.stringify({ ...receipt, noteText: "private" })),
    },
  ])
    assert.equal(readJobMemoryReceipt(bad), undefined);
  const job = {
    status: "done" as const,
    kind: "composer" as const,
    agentId: null,
    projectId,
    memoryReceipt: receipt,
  };
  assert.deepEqual(jobMemoryReceipt(job, projectId), receipt);
  assert.equal(jobMemoryReceipt(job, "prj_other"), undefined);
  assert.equal(jobMemoryReceipt({ ...job, status: "failed" }, projectId), undefined);
  assert.equal(jobMemoryReceipt({ ...job, kind: "acp" }, projectId), undefined);
});
