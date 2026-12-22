import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { acknowledgeJobs, pendingApprovals, readInbox } from "./notifications.ts";
import type { ChatMessage } from "../workspace/types.ts";
import type { Query } from "./retention.ts";

test("only active consent requests are surfaced, without script contents", () => {
  const msg: ChatMessage = {
    id: "1",
    role: "assistant",
    createdAt: 0,
    content: "",
    sandboxApproval: {
      script: "check",
      body: "private",
      hosts: [],
      projectId: null,
      workspaceHash: "a".repeat(64),
      workspacePaths: [],
    },
  };
  assert.deepEqual(pendingApprovals([msg], false), [{ id: "1", label: "Review script request" }]);
  assert.deepEqual(pendingApprovals([msg], true), []);
  assert.deepEqual(pendingApprovals([msg, { ...msg, id: "2", role: "user" }], false), []);
  const call = { id: "c", status: "pending" as const, server: "s", tool: "write", args: "private" };
  assert.deepEqual(
    pendingApprovals([{ ...msg, sandboxApproval: undefined, mcpCalls: [call] }], false),
    [{ id: "1", label: "Review tool request" }],
  );
  assert.deepEqual(
    pendingApprovals(
      [{ ...msg, sandboxApproval: undefined, mcpCalls: [{ ...call, status: "done" }] }],
      false,
    ),
    [],
  );
});

test("job receipts are scoped, race safe and independent of live UTC warnings", async () => {
  const db = new PGlite();
  const query: Query = async (text, args) =>
    (await db.query<Record<string, unknown>>(text, args)).rows;
  try {
    await db.exec(`
 create table user_jobs(id text primary key,user_id text,project_id text,status text,created_at timestamptz default now());
 create table user_projects(user_id text,id text,primary key(user_id,id));
 insert into user_projects values ('u','p');
 `);
    for (const name of [
      "0030_job_audit_events",
      "0033_project_budgets",
      "0035_job_notification_reads",
    ])
      await db.exec(
        await readFile(new URL("../../../migrations/" + name + ".sql", import.meta.url), "utf8"),
      );
    await db.exec(`insert into user_jobs(id,user_id,project_id,status) values ('a','u','p','queued'),('b','other','p','queued'),('c','u',null,'queued'),('d','u','q','queued');
 update user_jobs set status='running';
 update user_jobs set status='failed';
 insert into project_budgets(user_id,project_id,daily_tokens,used_tokens,daily_cents,used_cents) values ('u','p',100,79,10,8);`);
    const inbox = () => readInbox(query, "u", "p");
    const first = await inbox();
    assert.deepEqual(
      first.jobs.map((j) => j.jobId),
      ["a"],
    );
    assert.deepEqual(first.warnings, [{ resource: "cost", percent: 80 }]);
    const ids = first.jobs.map((j) => j.id);
    await acknowledgeJobs(query, "other", "p", ids);
    await acknowledgeJobs(query, "u", "q", ids);
    assert.equal((await inbox()).jobs.length, 1);
    await db.exec("update user_jobs set status='queued' where id='a'");
    assert.equal((await inbox()).jobs.length, 0);
    await db.exec(
      "update user_jobs set status='running' where id='a';update user_jobs set status='done' where id='a'; update project_budgets set used_tokens=100",
    );
    await acknowledgeJobs(query, "u", "p", ids);
    const next = await inbox();
    assert.deepEqual(
      next.jobs.map((j) => j.event),
      ["completed"],
    );
    assert.equal(next.warnings.length, 2);
    for (let i = 0; i < 2; i++)
      await acknowledgeJobs(
        query,
        "u",
        "p",
        next.jobs.map((j) => j.id),
      );
    assert.equal((await inbox()).jobs.length, 0);
    assert.equal((await readInbox(query, "u", null)).jobs[0]?.jobId, "c");
    await db.exec("update project_budgets set usage_day=usage_day-1");
    assert.deepEqual((await inbox()).warnings, []);
  } finally {
    await db.close();
  }
});
