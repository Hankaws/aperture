import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { claimQueuedJob, holdsClaim } from "./claim.ts";
import { recoverAbandonedJobs, waitingToContinue } from "./recover.ts";
import type { Query } from "./retention.ts";
import { completeComposerJob } from "./results.server.ts";
import { insertQueuedJob, retryQueuedJob } from "./slots.ts";
import { dropSteps, loadProgress, markCounted, modelSteps, saveStep } from "./steps.ts";

process.env.BETTER_AUTH_SECRET ??= "test-only-not-a-real-secret-for-sealing";
const dir = new URL("../../../migrations/", import.meta.url);
const pg = new PGlite();
for (const file of readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort())
  await pg.exec(readFileSync(new URL(file, dir), "utf8"));
const query: Query = async (text, params) =>
  (await pg.query<Record<string, unknown>>(text, params)).rows;
after(() => pg.close());

const errors = { stale: "stale", agent: "agent" };
const HERE = { userId: "u", projectId: "p" };
await pg.exec(`
  insert into user_projects(id,user_id,name) values ('p','u','P'),('q','u','Q');
  insert into project_autonomy_policies(user_id,project_id,mode) values ('u','p','autonomous'),('u','q','autonomous');
`);
beforeEach(() => pg.exec("delete from user_jobs; delete from user_job_events"));

async function start(id: string, more: { agentId?: string; projectId?: string } = {}) {
  const agentId = more.agentId ?? null;
  const job = {
    id,
    userId: "u",
    projectId: more.projectId ?? "p",
    kind: agentId ? ("acp" as const) : ("composer" as const),
    agentId,
    instruction: "x",
    payload: {} as never,
  };
  assert.equal(await insertQueuedJob(query, job, 9), true);
  return claim(id);
}
async function claim(id: string) {
  const claimedAt = await claimQueuedJob(query, { id, userId: "u" }, null);
  assert(claimedAt, `${id} was not claimed`);
  return { id, userId: "u", claimedAt };
}
/** As if the worker had claimed the job `ran` seconds before it was last seen, `ago` seconds ago. */
const silent = async (id: string, ago: number, ran = 0) => {
  const [row] = await query(
    `update user_jobs set job_seen_at=now()-make_interval(secs=>$2::int),
       job_claimed_at=now()-make_interval(secs=>$2::int+$3::int) where id=$1
     returning job_claimed_at::text as at`,
    [id, ago, ran],
  );
  return { id, userId: "u", claimedAt: String(row!.at) };
};
const row = async (id: string) => (await query("select * from user_jobs where id=$1", [id]))[0]!;
const steps = async (id: string) =>
  (await query("select step from user_job_steps where job_id=$1 order by step", [id])).map((r) =>
    String(r.step),
  );

test("a silent job is queued again with its steps, and the lost worker can no longer write", async () => {
  await start("job");
  const old = await silent("job", 61, 30);
  assert.equal(await saveStep(query, old, "model#1", { content: "secret reply" }), true);
  await markCounted(query, old, "first");
  const [saved] = await query("select result from user_job_steps", []);
  assert(!String(saved!.result).includes("secret"), "A step was saved in the clear");

  assert.deepEqual(await recoverAbandonedJobs(query, HERE, errors), [{ id: "job", userId: "u" }]);
  assert.deepEqual(await waitingToContinue(query, 10), [{ id: "job", userId: "u" }]);
  assert.equal(await holdsClaim(query, old), false);
  assert.equal(await saveStep(query, old, "model#2", {}), false);

  const next = await claim("job");
  const progress = await loadProgress(query, next);
  assert.deepEqual(progress, {
    steps: new Map([["model#1", { content: "secret reply" }]]),
    ranSeconds: 30,
    counted: true,
    secondCounted: false,
  });
  assert.equal(modelSteps(progress.steps), 1);
  assert.equal(await saveStep(query, old, "model#2", {}), false);
  await dropSteps(query, old);
  assert.equal(await saveStep(query, next, "model#2", {}), true);
  assert.deepEqual(await steps("job"), ["model#1", "model#2"]);

  const done = { ok: true as const, text: "done", edits: [], traces: [] };
  assert.equal(await completeComposerJob(query, { ...old, projectId: "p" }, done as never), false);
  assert.equal(await completeComposerJob(query, { ...next, projectId: "p" }, done as never), true);
  assert.deepEqual(await steps("job"), [], "A finished job kept its steps");
  assert.deepEqual(
    (await query("select event from user_job_events order by id", [])).map((r) => r.event),
    ["queued", "started", "resumed", "started", "completed"],
  );
});

test("a job that is still heard from is left alone, and asking keeps it so", async () => {
  await start("job");
  const mine = await silent("job", 50);
  assert.deepEqual(await recoverAbandonedJobs(query, HERE, errors), []);
  assert.equal(await holdsClaim(query, mine), true);
  const [seen] = await query(
    "select job_seen_at > now()-interval '5 seconds' as ok from user_jobs",
    [],
  );
  assert.equal(seen!.ok, true);
});

test("what cannot be continued fails, and says so", async () => {
  await start("agent", { agentId: "gemini" });
  await silent("agent", 61);
  await start("tired");
  await silent("tired", 61);
  await query("update user_jobs set recoveries=2 where id='tired'", []);
  await start("old");
  await silent("old", 25 * 3600);
  assert.deepEqual(await recoverAbandonedJobs(query, HERE, errors), []);
  for (const [id, error] of [
    ["agent", "agent"],
    ["tired", "stale"],
    ["old", "stale"],
  ] as const) {
    const now = await row(id);
    assert.deepEqual([now.status, now.error], ["failed", error], id);
    assert(now.finished_at);
  }
});

test("a claim made by the released version keeps the slower rule", async () => {
  await start("job");
  // That version sets the claim and never the mark, which is left from before.
  await query(
    "update user_jobs set job_claimed_at=now()-interval '5 minutes', job_seen_at=now()-interval '9 minutes'",
    [],
  );
  assert.deepEqual(await recoverAbandonedJobs(query, null, errors), []);
  await query("update user_jobs set job_seen_at=null", []);
  assert.deepEqual(await recoverAbandonedJobs(query, null, errors), []);
  assert.equal((await row("job")).status, "running");
});

test("a project only recovers its own jobs; the timer recovers everyone's, a few at a time", async () => {
  await start("a");
  await start("b", { projectId: "q" });
  await silent("a", 70);
  await silent("b", 80);
  assert.deepEqual(await recoverAbandonedJobs(query, { ...HERE, userId: "other" }, errors), []);
  assert.deepEqual(await recoverAbandonedJobs(query, null, errors, 1), [{ id: "b", userId: "u" }]);
  assert.deepEqual(await recoverAbandonedJobs(query, HERE, errors), [{ id: "a", userId: "u" }]);
});

test("a continued job still needs the project's permission", async () => {
  await start("job");
  await silent("job", 61);
  await recoverAbandonedJobs(query, HERE, errors);
  await query("update project_autonomy_policies set mode='manual' where project_id='p'", []);
  try {
    assert.equal(await claimQueuedJob(query, { id: "job", userId: "u" }, null), null);
  } finally {
    await query("update project_autonomy_policies set mode='autonomous'", []);
  }
});

test("Retry goes on after a failure and starts over after a stop", async () => {
  for (const [status, kept] of [
    ["failed", ["model#1"]],
    ["stopped", []],
  ] as const) {
    const id = `job-${status}`;
    const mine = await start(id);
    await saveStep(query, mine, "model#1", {});
    await markCounted(query, mine, "first");
    await markCounted(query, mine, "second");
    await query(
      "update user_jobs set status=$2, recoveries=2, ran_seconds=50, finished_at=now() where id=$1",
      [id, status],
    );
    assert.deepEqual(await steps(id), kept);
    assert.equal(await retryQueuedJob(query, { id, ...HERE }, 9), true);
    const next = await row(id);
    assert.deepEqual(
      [next.recoveries, next.ran_seconds, next.run_counted, next.second_counted],
      [0, 0, false, false],
    );
  }
});

test("a step takes the place of an older one with its name, which only the job's holder may do", async () => {
  await start("job");
  const old = await silent("job", 61);
  assert.equal(await saveStep(query, old, "web:page#1", "what it said then"), true);
  await recoverAbandonedJobs(query, HERE, errors);
  const mine = await claim("job");
  assert.equal(await saveStep(query, mine, "web:page#1", "what it says now"), true);
  assert.equal(await saveStep(query, old, "web:page#1", "from a lost server"), false);
  const { steps: saved } = await loadProgress(query, mine);
  assert.deepEqual([...saved], [["web:page#1", "what it says now"]]);
});

test("a step this server cannot read starts the job over", async () => {
  const mine = await start("job");
  await saveStep(query, mine, "model#1", {});
  await saveStep(query, mine, "model#2", {});
  await query(
    "update user_job_steps set result='aperture.v2:gone:AAAA:AAAA:AAAA' where step='model#1'",
    [],
  );
  assert.equal((await loadProgress(query, mine)).steps.size, 0);
  assert.deepEqual(await steps("job"), []);
});

test("deleting a job deletes its steps", async () => {
  const mine = await start("job");
  await saveStep(query, mine, "model#1", {});
  await query("delete from user_jobs", []);
  assert.deepEqual(await query("select * from user_job_steps", []), []);
});
