import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { failStaleJobsForProject, pruneFinishedJobs, type Query } from "./retention.ts";

// One database for the file: starting PGLite is most of the test's time.
let shared: Promise<{ pg: PGlite; query: Query }> | null = null;
function database() {
  shared ??= open();
  return shared;
}

const dir = new URL("../../../migrations/", import.meta.url);
const migrations = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

async function open() {
  const pg = new PGlite();
  for (const file of migrations) {
    await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const query: Query = async (text, params) =>
    (await pg.query<Record<string, unknown>>(text, params)).rows;
  return { pg, query };
}

async function job(query: Query, id: string, userId: string, status: string, daysAgo: number) {
  await query(
    `insert into user_jobs (id, user_id, kind, instruction, status, created_at, finished_at)
     values ($1, $2, 'composer', 'x', $3, now() - make_interval(days => $4::int),
       case when $3 in ('done', 'failed', 'stopped') then now() - make_interval(days => $4::int) end)`,
    [id, userId, status, daysAgo],
  );
}

const ids = async (query: Query, userId: string) =>
  (await query(`select id from user_jobs where user_id = $1`, [userId])).map((row) =>
    String(row.id),
  );

test("finished jobs past 30 days go; running, queued and other people's jobs stay", async () => {
  const { query } = await database();
  for (let day = 0; day < 40; day++) await job(query, `u-${day}`, "u", "done", day);
  await job(query, "u-running", "u", "running", 50);
  await job(query, "u-queued", "u", "queued", 50);
  await job(query, "v-old", "v", "done", 90);

  assert.equal(await pruneFinishedJobs(query, "u", null), 10);
  const left = await ids(query, "u");
  assert.equal(left.length, 32);
  assert.ok(left.includes("u-running") && left.includes("u-queued"));
  assert.ok(!left.includes("u-30") && left.includes("u-29"));
  assert.deepEqual(await ids(query, "v"), ["v-old"]);

  assert.equal(await pruneFinishedJobs(query, "u", null), 0);
});

test("only the newest 30 finished jobs are kept, even when all are recent", async () => {
  const { pg, query } = await database();
  for (let i = 0; i < 35; i++) {
    await query(
      `insert into user_jobs (id, user_id, kind, instruction, status, created_at, finished_at)
       values ($1, 'w', 'composer', 'x', 'done', now() - make_interval(mins => $2::int), now())`,
      [`w-${i}`, i],
    );
  }
  assert.equal(await pruneFinishedJobs(query, "w", null), 5);
  const left = await ids(query, "w");
  assert.equal(left.length, 30);
  for (const gone of ["w-30", "w-31", "w-32", "w-33", "w-34"]) {
    assert.ok(!left.includes(gone), gone);
  }
  await pg.close();
});

test("retention limits are independent across projects", async () => {
  const { pg, query } = await open();
  await query(
    `insert into user_projects (id, user_id, name) values
      ('prj_retain_a', 'retention-user', 'A'),
      ('prj_retain_b', 'retention-user', 'B')`,
    [],
  );
  for (let i = 0; i < 35; i++) {
    await query(
      `insert into user_jobs (id, user_id, project_id, kind, instruction, status, created_at, finished_at)
       values ($1, 'retention-user', 'prj_retain_a', 'composer', 'x', 'done',
         now() - make_interval(mins => $2::int), now())`,
      [`a-${i}`, i],
    );
  }
  await query(
    `insert into user_jobs (id, user_id, project_id, kind, instruction, status, created_at, finished_at)
     values ('b-old', 'retention-user', 'prj_retain_b', 'composer', 'x', 'done',
       now() - interval '90 days', now() - interval '90 days')`,
    [],
  );
  assert.equal(await pruneFinishedJobs(query, "retention-user", "prj_retain_a"), 5);
  assert.equal(await pruneFinishedJobs(query, "retention-user", "prj_retain_b"), 1);
  const remainingA = await query(
    `select id from user_jobs where user_id = $1 and project_id = $2`,
    ["retention-user", "prj_retain_a"],
  );
  const remainingB = await query(
    `select id from user_jobs where user_id = $1 and project_id = $2`,
    ["retention-user", "prj_retain_b"],
  );
  assert.equal(remainingA.length, 30);
  assert.equal(remainingB.length, 0);
  await pg.close();
});

test("stale job cleanup is isolated to the requested project", async () => {
  const { pg, query } = await open();
  await query(
    `insert into user_projects (id, user_id, name) values
      ('prj_stale_a', 'stale-user', 'A'),
      ('prj_stale_b', 'stale-user', 'B')`,
    [],
  );
  await query(
    `insert into user_jobs (id, user_id, project_id, kind, instruction, status, created_at)
     values
      ('stale-a', 'stale-user', 'prj_stale_a', 'composer', 'x', 'running', now() - interval '20 minutes'),
      ('stale-b', 'stale-user', 'prj_stale_b', 'composer', 'x', 'running', now() - interval '20 minutes'),
      ('fresh-a', 'stale-user', 'prj_stale_a', 'composer', 'x', 'running', now())`,
    [],
  );
  assert.equal(
    await failStaleJobsForProject(query, "stale-user", "prj_stale_a", "sealed-error", 15),
    1,
  );
  const rows = await query(`select id, status from user_jobs where user_id = $1 order by id`, [
    "stale-user",
  ]);
  assert.deepEqual(
    rows.map((row) => [String(row.id), String(row.status)]),
    [
      ["fresh-a", "running"],
      ["stale-a", "failed"],
      ["stale-b", "running"],
    ],
  );
  await pg.close();
});

test("stale job cleanup treats the local workspace as its own null project", async () => {
  const { pg, query } = await open();
  await query(
    `insert into user_jobs (id, user_id, kind, instruction, status, created_at)
     values
      ('local-stale', 'local-user', 'composer', 'x', 'running', now() - interval '20 minutes'),
      ('project-stale', 'local-user', 'composer', 'x', 'running', now() - interval '20 minutes')`,
    [],
  );
  await query(
    `insert into user_projects (id, user_id, name) values ('prj_local_scope', 'local-user', 'Project')`,
    [],
  );
  await query(`update user_jobs set project_id = 'prj_local_scope' where id = 'project-stale'`, []);
  assert.equal(await failStaleJobsForProject(query, "local-user", null, "sealed-error", 15), 1);
  const rows = await query(`select id, status from user_jobs where user_id = $1 order by id`, [
    "local-user",
  ]);
  assert.deepEqual(
    rows.map((row) => [String(row.id), String(row.status)]),
    [
      ["local-stale", "failed"],
      ["project-stale", "running"],
    ],
  );
  await pg.close();
});

test("a late claim preserves the queue timestamp without timing out a new run", async () => {
  const { pg, query } = await open();
  try {
    await query(
      `insert into user_jobs(id,user_id,kind,instruction,status,created_at,job_claimed_at)
 values('late','late-user','composer','x','running',now()-interval '1 day',now())`,
      [],
    );
    assert.equal(await failStaleJobsForProject(query, "late-user", null, "sealed-error", 15), 0);
    await query(
      "update user_jobs set job_claimed_at=now()-interval '16 minutes' where id='late'",
      [],
    );
    assert.equal(await failStaleJobsForProject(query, "late-user", null, "sealed-error", 15), 1);
  } finally {
    await pg.close();
  }
});
