import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

async function database() {
  const pg = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  return pg;
}

test("job lifecycle transitions are recorded atomically and scoped to their project", async () => {
  const pg = await database();
  await pg.query(
    `insert into user_projects (id, user_id, name) values
      ('events-project-a', 'events-user', 'A'),
      ('events-project-b', 'events-user', 'B')`,
  );
  await pg.query(
    `insert into user_jobs (id, user_id, project_id, kind, instruction, status)
     values ('events-job-a', 'events-user', 'events-project-a', 'composer', 'private prompt', 'queued'),
       ('events-job-b', 'events-user', 'events-project-b', 'composer', 'another prompt', 'queued')`,
  );

  await pg.query(`update user_jobs set status = 'paused' where id = 'events-job-a'`);
  await pg.query(`update user_jobs set status = 'queued' where id = 'events-job-a'`);
  await pg.query(`update user_jobs set status = 'running' where id = 'events-job-a'`);
  await pg.query(`update user_jobs set status = 'done' where id = 'events-job-a'`);
  await pg.query(`update user_jobs set status = 'done' where id = 'events-job-a'`);

  const events = await pg.query<{
    event_type: string;
    from_status: string | null;
    to_status: string;
    project_id: string;
  }>(
    `select event_type, from_status, to_status, project_id
     from user_job_events
     where user_id = 'events-user' and job_id = 'events-job-a'
     order by occurred_at asc, id asc`,
  );
  assert.deepEqual(
    events.rows.map((event) => [
      event.event_type,
      event.from_status,
      event.to_status,
      event.project_id,
    ]),
    [
      ["queued", null, "queued", "events-project-a"],
      ["paused", "queued", "paused", "events-project-a"],
      ["resumed", "paused", "queued", "events-project-a"],
      ["started", "queued", "running", "events-project-a"],
      ["completed", "running", "done", "events-project-a"],
    ],
  );

  const otherProject = await pg.query(
    `select id from user_job_events
     where user_id = 'events-user' and project_id = 'events-project-b'`,
  );
  assert.equal(otherProject.rows.length, 1);

  const columns = await pg.query<{ column_name: string }>(
    `select column_name from information_schema.columns
     where table_name = 'user_job_events'`,
  );
  const names = columns.rows.map((row) => row.column_name);
  assert.ok(!names.includes("instruction"));
  assert.ok(!names.includes("payload"));
  assert.ok(!names.includes("result_text"));
  await pg.close();
});

test("job events survive finished-job pruning", async () => {
  const pg = await database();
  await pg.query(
    `insert into user_projects (id, user_id, name)
     values ('events-retain-project', 'events-retain-user', 'Retention')`,
  );
  await pg.query(
    `insert into user_jobs (id, user_id, project_id, kind, instruction, status, created_at, finished_at)
     values ('events-retain-job', 'events-retain-user', 'events-retain-project',
       'composer', 'private prompt', 'done', now() - interval '90 days', now() - interval '90 days')`,
  );
  await pg.query(
    `delete from user_jobs
     where id = 'events-retain-job' and status in ('done', 'failed', 'stopped')`,
  );
  const events = await pg.query(
    `select id from user_job_events
     where user_id = 'events-retain-user' and job_id = 'events-retain-job'`,
  );
  assert.equal(events.rows.length, 1);
  await pg.close();
});

test("failed and stopped jobs record retries and terminal transitions", async () => {
  const pg = await database();
  await pg.query(
    `insert into user_projects (id, user_id, name)
     values ('events-retry-project', 'events-retry-user', 'Retry')`,
  );
  await pg.query(
    `insert into user_jobs (id, user_id, project_id, kind, instruction, status)
     values ('events-retry-job', 'events-retry-user', 'events-retry-project',
       'composer', 'private prompt', 'failed')`,
  );
  await pg.query(`update user_jobs set status = 'queued' where id = 'events-retry-job'`);
  await pg.query(`update user_jobs set status = 'running' where id = 'events-retry-job'`);
  await pg.query(`update user_jobs set status = 'stopped' where id = 'events-retry-job'`);

  const events = await pg.query<{
    event_type: string;
    from_status: string | null;
    to_status: string;
  }>(
    `select event_type, from_status, to_status
     from user_job_events
     where user_id = 'events-retry-user' and job_id = 'events-retry-job'
     order by occurred_at asc, id asc`,
  );
  assert.deepEqual(
    events.rows.map((event) => [event.event_type, event.from_status, event.to_status]),
    [
      ["failed", null, "failed"],
      ["retried", "failed", "queued"],
      ["started", "queued", "running"],
      ["stopped", "running", "stopped"],
    ],
  );
  await pg.close();
});
