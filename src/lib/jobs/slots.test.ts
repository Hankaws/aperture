import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Query } from "./retention.ts";
import { insertQueuedJob } from "./slots.ts";

const dir = new URL("../../../migrations/", import.meta.url);
const migrations = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

async function open(upTo = "~") {
  const pg = new PGlite();
  for (const file of migrations.filter((f) => f < upTo)) {
    await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const query: Query = async (text, params) =>
    (await pg.query<Record<string, unknown>>(text, params)).rows;
  return { pg, query };
}

// One database for the file: starting PGLite is most of the test's time.
let shared: ReturnType<typeof open> | null = null;
const database = () => (shared ??= open());

const start = (
  query: Query,
  id: string,
  userId: string,
  cap: number,
  projectId: string | null = null,
) =>
  insertQueuedJob(
    query,
    {
      id,
      userId,
      projectId,
      kind: "composer",
      agentId: null,
      instruction: "x",
      payload: { mode: "composer", instruction: "x", history: [], files: [] },
    },
    cap,
  );

const slots = async (query: Query, userId: string) =>
  (
    await query(
      `select slot from user_jobs where user_id = $1 and status in ('queued', 'running', 'paused') order by slot`,
      [userId],
    )
  ).map((row) => row.slot);

test("a plan's cap is the number of jobs that can be live at once", async () => {
  const { query } = await database();
  assert.equal(await start(query, "a1", "a", 1), true);
  assert.equal(await start(query, "a2", "a", 1), false);
  const stored = await query("select payload from user_jobs where id = 'a1'", []);
  assert.equal(typeof stored[0]?.payload, "string");
  assert.notEqual(
    stored[0]?.payload,
    JSON.stringify({ mode: "composer", instruction: "x", history: [], files: [] }),
    "the persisted agent input is encrypted rather than stored as plain JSON",
  );

  for (const id of ["b1", "b2", "b3"]) assert.equal(await start(query, id, "b", 3), true);
  assert.equal(await start(query, "b4", "b", 3), false);
  assert.deepEqual(await slots(query, "b"), [0, 1, 2]);
  assert.deepEqual(await slots(query, "a"), [0], "another account's jobs do not count");
});

test("a finished job frees its slot", async () => {
  const { query } = await database();
  for (const id of ["c1", "c2", "c3"]) await start(query, id, "c", 3);
  await query(`update user_jobs set status = 'done', finished_at = now() where id = 'c2'`, []);
  assert.equal(await start(query, "c4", "c", 3), true);
  assert.deepEqual(await slots(query, "c"), [0, 1, 2]);
  assert.equal(await start(query, "c5", "c", 3), false);
});

test("starts sent together never pass the cap", async () => {
  const { query } = await database();
  const started = await Promise.all(
    Array.from({ length: 6 }, (_, i) => start(query, `d${i}`, "d", 3)),
  );
  assert.equal(started.filter(Boolean).length, 3);
  assert.deepEqual(await slots(query, "d"), [0, 1, 2]);
});

test("two live jobs of one account cannot hold the same slot", async () => {
  const { query } = await database();
  await start(query, "e1", "e", 1);
  await assert.rejects(
    query(
      `insert into user_jobs (id, user_id, kind, instruction, status, slot)
       values ('e2', 'e', 'composer', 'x', 'running', 0)`,
      [],
    ),
    /duplicate key/,
  );
});

test("the migration gives jobs already live a slot each", async () => {
  const { pg, query } = await open("0015");
  for (const [id, user, status] of [
    ["f1", "f", "running"],
    ["f2", "f", "queued"],
    ["f3", "f", "done"],
    ["g1", "g", "queued"],
  ]) {
    await query(
      `insert into user_jobs (id, user_id, kind, instruction, status) values ($1, $2, 'composer', 'x', $3)`,
      [id, user, status],
    );
  }
  for (const file of migrations.filter((f) => f >= "0015")) {
    await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  assert.deepEqual(await slots(query, "f"), [0, 1]);
  assert.deepEqual(await slots(query, "g"), [0]);
  assert.equal(await start(query, "f4", "f", 3), true);
  assert.equal(await start(query, "f5", "f", 3), false);
  await pg.close();
});
test("paused jobs keep their slot until resumed or stopped", async () => {
  const { query } = await database();
  assert.equal(await start(query, "pause-a", "pause-user", 1), true);
  await query("update user_jobs set status = 'paused' where id = $1 and status = 'queued'", [
    "pause-a",
  ]);
  assert.deepEqual(await slots(query, "pause-user"), [0]);
  assert.equal(await start(query, "pause-b", "pause-user", 1), false);

  await query("update user_jobs set status = 'queued' where id = $1 and status = 'paused'", [
    "pause-a",
  ]);
  assert.deepEqual(await slots(query, "pause-user"), [0]);
  await query("update user_jobs set status = 'stopped', finished_at = now() where id = $1", [
    "pause-a",
  ]);
  assert.equal(await start(query, "pause-b", "pause-user", 1), true);
});

test("project jobs retain their project and reject another owner", async () => {
  const { query } = await database();
  await query("insert into user_projects (id, user_id, name) values ($1, $2, $3)", [
    "prj_project_a",
    "owner-a",
    "Encrypted name",
  ]);
  assert.equal(await start(query, "project-job-1", "owner-a", 2, "prj_project_a"), true);
  const rows = await query("select project_id from user_jobs where id = $1", ["project-job-1"]);
  assert.equal(rows[0]?.project_id, "prj_project_a");
  await assert.rejects(
    start(query, "project-job-2", "owner-b", 2, "prj_project_a"),
    /foreign key/i,
  );
});

test("a failed job can be retried only when a live slot is available", async () => {
  const { query } = await database();
  assert.equal(await start(query, "retry-a", "retry-user", 1), true);
  await query(
    "update user_jobs set status = 'failed', error = 'failed', finished_at = now() where id = $1",
    ["retry-a"],
  );
  const { retryQueuedJob } = await import("./slots.ts");
  assert.equal(
    await retryQueuedJob(query, { id: "retry-a", userId: "retry-user", projectId: null }, 1),
    true,
  );
  const rows = await query("select status, error, slot, payload from user_jobs where id = $1", [
    "retry-a",
  ]);
  assert.equal(rows[0]?.status, "queued");
  assert.equal(rows[0]?.error, null);
  assert.equal(rows[0]?.slot, 0);
  assert.equal(typeof rows[0]?.payload, "string");

  await query("update user_jobs set status = 'failed', finished_at = now() where id = $1", [
    "retry-a",
  ]);
  assert.equal(await start(query, "retry-b", "retry-user", 1), true);
  assert.equal(
    await retryQueuedJob(query, { id: "retry-a", userId: "retry-user", projectId: null }, 1),
    false,
    "a retry cannot exceed the account's live-job cap",
  );
});

test("concurrent retries cannot claim the same account slot", async () => {
  const { query } = await database();
  assert.equal(await start(query, "retry-race-a", "retry-race-user", 2), true);
  assert.equal(await start(query, "retry-race-b", "retry-race-user", 2), true);
  await query(
    `update user_jobs set status = 'failed', error = 'failed', finished_at = now()
     where id in ('retry-race-a', 'retry-race-b')`,
    [],
  );

  const { retryQueuedJob } = await import("./slots.ts");
  const results = await Promise.all([
    retryQueuedJob(query, { id: "retry-race-a", userId: "retry-race-user", projectId: null }, 1),
    retryQueuedJob(query, { id: "retry-race-b", userId: "retry-race-user", projectId: null }, 1),
  ]);

  assert.equal(results.filter(Boolean).length, 1);
  assert.deepEqual(await slots(query, "retry-race-user"), [0]);
});

test("a concurrent live-slot unique conflict is an unavailable retry slot", async () => {
  const { retryQueuedJob } = await import("./slots.ts");
  const conflict = Object.assign(new Error("duplicate key"), {
    code: "23505",
    constraint: "user_jobs_live_slot_idx",
  });
  const query: Query = async () => {
    throw conflict;
  };

  const job = { id: "retry-race", userId: "retry-race-user", projectId: null };
  assert.equal(await retryQueuedJob(query, job, 1), false);
});

test("retry does not hide unrelated database errors", async () => {
  const { retryQueuedJob } = await import("./slots.ts");
  const query: Query = async () => {
    throw new Error("database unavailable");
  };

  const job = { id: "retry-error", userId: "retry-error-user", projectId: null };
  await assert.rejects(retryQueuedJob(query, job, 1), /database unavailable/);
});
