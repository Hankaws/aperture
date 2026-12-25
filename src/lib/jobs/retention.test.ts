import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  failStaleJobsForProject,
  makeRoomForJob,
  pruneFinishedJobs,
  removeOldJobs,
  type Query,
} from "./retention.ts";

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

test("a job that starts makes room: the oldest finished ones past an account's size go whole", async () => {
  const { pg, query } = await open();
  try {
    await query(
      `insert into user_projects (id, user_id, name) values
        ('prj_a', 'ann', 'A'), ('prj_b', 'ann', 'B'), ('prj_c', 'bob', 'C')`,
      [],
    );
    // Text the database cannot pack, as sealed text is.
    const text = (length: number) => randomBytes(length).toString("base64url").slice(0, length);
    const add = (
      id: string,
      projectId: string,
      status: string,
      hoursAgo: number,
      kept: { payload?: number; result?: number } = {},
    ) =>
      query(
        `insert into user_jobs (id, user_id, project_id, kind, instruction, status, created_at, finished_at, payload, result_edits)
         values ($1, $2, $3, 'composer', 'x', $4, now() - make_interval(hours => $5::int),
           case when $4 in ('done', 'failed', 'stopped') then now() end, $6, $7)`,
        [
          id,
          projectId === "prj_c" ? "bob" : "ann",
          projectId,
          status,
          hoursAgo,
          kept.payload ? text(kept.payload) : null,
          kept.result ? text(kept.result) : null,
        ],
      );
    await add("newest", "prj_a", "failed", 1, { payload: 3_000 });
    await query(
      `insert into user_job_steps (job_id, step, result) values ('newest', 'model#1', $1)`,
      [text(3_000)],
    );
    await add("next", "prj_b", "done", 2, { result: 3_000 });
    await add("third", "prj_a", "stopped", 3, { payload: 3_000 });
    await add("small-but-older", "prj_b", "done", 4, { result: 10 });
    await add("waiting", "prj_a", "paused", 50, { payload: 9_000 });
    await add("running", "prj_b", "running", 0, { payload: 9_000 });
    await add("theirs", "prj_c", "failed", 9, { payload: 20_000 });
    const left = async () => (await ids(query, "ann")).sort();

    // 3,000 and its step's 3,000, then 3,000: within 10,000. The next would pass it.
    assert.equal(await makeRoomForJob(query, "ann", "prj_a", 10_000), 2);
    assert.deepEqual(await left(), ["newest", "next", "running", "waiting"]);
    assert.equal(await makeRoomForJob(query, "ann", "prj_a", 10_000), 0);
    assert.deepEqual(await ids(query, "bob"), ["theirs"]);

    // The time and number of its own project's jobs are held at the same moment.
    await add("month-old", "prj_a", "done", 24 * 31);
    await query("update user_jobs set finished_at = created_at where id = 'month-old'", []);
    assert.equal(await makeRoomForJob(query, "ann", "prj_a"), 1);
  } finally {
    await pg.close();
  }
});

test("old jobs go for every account, also when nobody opens the project", async () => {
  const { pg, query } = await open();
  try {
    await job(query, "ann-old", "ann", "done", 31);
    await job(query, "ann-new", "ann", "failed", 29);
    await job(query, "bob-old", "bob", "stopped", 400);
    // Given up long ago: its server ended, and nobody came back to it.
    await job(query, "bob-lost", "bob", "running", 31);
    await job(query, "bob-waits", "bob", "queued", 31);
    await job(query, "bob-paused", "bob", "paused", 31);
    // Queued long ago, but a server was at it this month.
    await job(query, "bob-seen", "bob", "queued", 40);
    await query(
      `update user_jobs set job_seen_at = now() - interval '2 days' where id = 'bob-seen'`,
      [],
    );
    // Kept by an older version: done, with its copy of the project.
    await query("update user_jobs set payload = 'the project'", []);
    await job(query, "bob-done", "bob", "done", 3);
    await query("update user_jobs set payload = 'the project' where id = 'bob-done'", []);

    assert.equal(await removeOldJobs(query), 4);
    const rows = await query("select id, payload from user_jobs order by id", []);
    assert.deepEqual(
      rows.map((row) => [row.id, row.payload]),
      [
        ["ann-new", "the project"],
        ["bob-done", null],
        ["bob-paused", "the project"],
        ["bob-seen", "the project"],
      ],
    );
    assert.equal(await removeOldJobs(query), 0);
  } finally {
    await pg.close();
  }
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
