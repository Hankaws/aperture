import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pruneFinishedJobs, type Query } from "./retention.ts";

test("event reconciliation preserves history, metadata and ordering while cascading deleted project scopes", async () => {
  const db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  const apply = async (name: string) => db.exec(await readFile(new URL(name, dir), "utf8"));
  const rows: Query = async (sql, params) =>
    (await db.query<Record<string, unknown>>(sql, params)).rows;
  try {
    for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql") && f < "0041_").sort())
      await apply(name);

    await db.exec(`
      insert into user_projects(id,user_id,name) values
        ('prj_a','a','Same name'),('prj_b','b','Same name'),('prj_gone','a','Removed');
      insert into user_jobs(id,user_id,project_id,kind,instruction,status) values
        ('old-a','a','prj_a','composer','private A','queued'),
        ('old-b','b','prj_b','composer','private B','queued'),
        ('orphan','a','prj_gone','composer','private gone','queued'),
        ('local-a','a',null,'composer','local work','queued');
      update user_jobs set status='running';
      update user_jobs set status='done';
      insert into job_notification_reads(event_id)
        select id from user_job_events where event='completed';
      delete from user_projects where id='prj_gone';
    `);
    const orphanBefore = await rows("select id from user_job_events where job_id='orphan'", []);
    assert.equal(orphanBefore.length, 3);
    const before = await rows(
      "select id::text,event,user_id,project_id from user_job_events where job_id <> 'orphan' order by id",
      [],
    );
    await apply("0041_job_event_lifecycle_scope.sql");
    assert.deepEqual(
      await rows("select id::text,event,user_id,project_id from user_job_events order by id", []),
      before,
      "existing valid event IDs and consumers retain the same order",
    );
    assert.equal((await rows("select * from job_notification_reads", [])).length, 3);
    assert.deepEqual(
      await rows(
        "select from_status,to_status from user_job_events where job_id='old-a' order by id",
        [],
      ),
      [
        { from_status: null, to_status: "queued" },
        { from_status: null, to_status: "running" },
        { from_status: null, to_status: "done" },
      ],
    );

    await db.exec(`
      insert into user_jobs(id,user_id,project_id,kind,instruction,status,created_at,finished_at)
        values ('retain-a','a','prj_a','composer','never in events','done',now()-interval '90 days',now()-interval '90 days');
      insert into user_jobs(id,user_id,project_id,kind,instruction,status)
        values ('retry-a','a','prj_a','composer','private prompt','failed');
      update user_jobs set status='queued' where id='retry-a';
      update user_jobs set status='paused' where id='retry-a';
      update user_jobs set status='queued' where id='retry-a';
      update user_jobs set status='running' where id='retry-a';
      update user_jobs set status='stopped' where id='retry-a';
      update user_jobs set status='stopped' where id='retry-a';
    `);
    assert.deepEqual(
      await rows(
        "select event,from_status,to_status from user_job_events where job_id='retry-a' order by id",
        [],
      ),
      [
        { event: "failed", from_status: null, to_status: "failed" },
        { event: "retried", from_status: "failed", to_status: "queued" },
        { event: "paused", from_status: "queued", to_status: "paused" },
        { event: "resumed", from_status: "paused", to_status: "queued" },
        { event: "started", from_status: "queued", to_status: "running" },
        { event: "stopped", from_status: "running", to_status: "stopped" },
      ],
    );
    assert.equal(await pruneFinishedJobs(rows, "a", "prj_a"), 1);
    assert.deepEqual(await rows("select id from user_jobs where id='retain-a'", []), []);
    assert.deepEqual(await rows("select event from user_job_events where job_id='retain-a'", []), [
      { event: "completed" },
    ]);
    await assert.rejects(
      db.exec(
        "insert into user_job_events(job_id,user_id,project_id,event,to_status) values ('bad','b','prj_a','queued','queued')",
      ),
      /foreign key constraint/i,
    );
    const columns = await rows(
      "select column_name from information_schema.columns where table_name='user_job_events' order by column_name",
      [],
    );
    assert.deepEqual(
      columns.map((c) => c.column_name),
      ["created_at", "event", "from_status", "id", "job_id", "project_id", "to_status", "user_id"],
    );
    await db.exec("delete from user_projects where id='prj_a' and user_id='a'");
    assert.deepEqual(
      await rows("select distinct job_id from user_job_events order by job_id", []),
      [{ job_id: "local-a" }, { job_id: "old-b" }],
    );
    assert.equal((await rows("select * from job_notification_reads", [])).length, 2);
  } finally {
    await db.close();
  }
});
