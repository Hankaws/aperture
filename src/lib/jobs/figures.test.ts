import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { figuresFrom, newMeter, type ModelFigures } from "../agent/figures.ts";
import { claimQueuedJob } from "./claim.ts";
import { jobFigures } from "./figures.ts";
import type { Query } from "./retention.ts";
import { insertQueuedJob, retryQueuedJob } from "./slots.ts";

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

const HERE = { id: "job", userId: "u", projectId: "p" };
await pg.exec(`
  insert into user_projects(id,user_id,name) values ('p','u','P');
  insert into project_autonomy_policies(user_id,project_id,mode) values ('u','p','autonomous');
`);
beforeEach(async () => {
  await pg.exec("delete from user_jobs");
  const job = { ...HERE, kind: "composer", agentId: null, instruction: "x", payload: {} } as const;
  assert.equal(await insertQueuedJob(query, job as never, 3), true);
});

const saved = async () => (await query("select figures from user_jobs", []))[0]!.figures;
const status = (to: string) => query("update user_jobs set status=$1", [to]);
/** What a worker does when it takes the job: claim it, and count on from what is there. */
async function work() {
  const claimedAt = await claimQueuedJob(query, HERE, null);
  assert(claimedAt);
  return jobFigures(query, { id: "job", userId: "u", claimedAt }, await saved());
}
const grok = (parts: Partial<ModelFigures> = {}): ModelFigures => ({
  provider: "grok",
  model: "grok-4.5",
  calls: 1,
  retries: 0,
  input: 1000,
  cached: 0,
  output: 100,
  unreported: 0,
  usd: 0.5,
  ...parts,
});

test("a job keeps what it used, and a stop does not lose the last of it", async () => {
  const worker = await work();
  await worker.save();
  assert.equal(await saved(), null, "it has asked no model yet");
  await worker.save([grok()]);
  assert.deepEqual(figuresFrom(await saved())?.models, [grok()]);
  await status("stopped");
  await worker.save([grok({ calls: 2 })]);
  assert.equal(figuresFrom(await saved())?.models[0]!.calls, 2);
});

test("the next server, and a retry, count on from there", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const first = await work();
  t.mock.timers.tick(5_000);
  await first.save([grok()]);
  await status("failed");
  assert.equal(await retryQueuedJob(query, HERE, 3), true);
  // The first worker is late: the job waits for the next one, which counts on from what is saved.
  await first.save([grok({ calls: 9 })]);
  const next = await work();
  await first.save([grok({ calls: 9 })]);
  assert.deepEqual(next.before, [grok()]);
  t.mock.timers.tick(2_000);
  const meter = newMeter(next.save, next.before);
  const call = await meter.call({ provider: "grok", model: "grok-4.5" }, false);
  assert.deepEqual(figuresFrom(await saved()), {
    models: [grok({ calls: 2, unreported: 1 })],
    ms: 7_000,
  });
  call.used({ input: 10, output: 1, usd: 0.25 });
  await call.end("whole");
  // Nothing new, but the time goes on.
  t.mock.timers.tick(1_000);
  await next.save();
  assert.deepEqual(figuresFrom(await saved()), {
    models: [grok({ calls: 2, input: 1010, output: 101, usd: 0.75 })],
    ms: 8_000,
  });
});

test("saves go in order, one at a time, and a failed one does not fail the job", async () => {
  const claim = { id: "job", userId: "u", claimedAt: "now" };
  const written: number[] = [];
  let writing = 0;
  const slow: Query = async (_text, params) => {
    assert.equal(++writing, 1);
    await new Promise((resolve) => setTimeout(resolve, 2));
    writing -= 1;
    const calls = figuresFrom(JSON.parse(String(params[3])))!.models[0]!.calls;
    if (calls === 1) throw new Error("database down");
    written.push(calls);
    return [];
  };
  const figures = jobFigures(slow, claim, null);
  await figures.save([grok()]);
  void figures.save([grok({ calls: 2 })]);
  await figures.save([grok({ calls: 3 })]);
  assert.equal(written.at(-1), 3);
});
