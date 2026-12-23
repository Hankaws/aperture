import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("job status transitions are captured atomically without storing execution content", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table user_jobs (
        id text primary key,
        user_id text not null,
        project_id text,
        status text not null
      );
    `);
    const migration = await readFile(
      new URL("../../../migrations/0030_job_audit_events.sql", import.meta.url),
      "utf8",
    );
    await db.exec(migration);

    await db.query(
      "insert into user_jobs (id, user_id, project_id, status) values ($1, $2, $3, $4)",
      ["job_1", "user_1", "prj_1", "queued"],
    );
    await db.query("update user_jobs set status = 'running' where id = $1", ["job_1"]);
    await db.query("update user_jobs set status = 'done' where id = $1", ["job_1"]);
    await db.query("update user_jobs set status = 'done' where id = $1", ["job_1"]);

    const events = await db.query(
      "select event, job_id, user_id, project_id from user_job_events order by id",
    );
    assert.deepEqual(events.rows, [
      { event: "queued", job_id: "job_1", user_id: "user_1", project_id: "prj_1" },
      { event: "started", job_id: "job_1", user_id: "user_1", project_id: "prj_1" },
      { event: "completed", job_id: "job_1", user_id: "user_1", project_id: "prj_1" },
    ]);
  } finally {
    await db.close();
  }
});

test("pause, resume, retry, failure and stop transitions are distinguished", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table user_jobs (
        id text primary key,
        user_id text not null,
        project_id text,
        status text not null
      );
    `);
    const migration = await readFile(
      new URL("../../../migrations/0030_job_audit_events.sql", import.meta.url),
      "utf8",
    );
    await db.exec(migration);
    await db.query(
      "insert into user_jobs (id, user_id, project_id, status) values ('job_2', 'user_1', null, 'queued')",
    );
    for (const status of [
      "paused",
      "queued",
      "running",
      "failed",
      "queued",
      "running",
      "stopped",
    ]) {
      await db.query("update user_jobs set status = $1 where id = 'job_2'", [status]);
    }
    const events = await db.query<{ event: string }>(
      "select event from user_job_events order by id",
    );
    assert.deepEqual(
      events.rows.map((row) => row.event),
      ["queued", "paused", "resumed", "started", "failed", "retried", "started", "stopped"],
    );
  } finally {
    await db.close();
  }
});
