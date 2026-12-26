import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { enqueueOccurrence, scheduleBatchSql } from "./schedule.ts";

test("scheduled jobs respect ownership, policy, budgets, capacity and cadence", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
 create table "user"("id" text,"createdAt" timestamptz);
 create table user_projects(user_id text,id text,created_at timestamptz default now(),primary key(user_id,id));
 create table project_workspaces(user_id text,project_id text,revision bigint);
 create table project_autonomy_policies(user_id text,project_id text,mode text);
 create table user_autonomy_policies(user_id text,mode text,updated_at timestamptz default now());
 create table project_execution_policies(user_id text,project_id text,allow_background_jobs boolean);
 create table user_jobs(id text primary key,user_id text,project_id text,status text,slot integer,kind text,instruction text,payload text);
 insert into user_projects values('u','p');
 insert into project_workspaces values('u','p',2);
 insert into user_autonomy_policies values('u','autonomous');
 insert into project_autonomy_policies values('u','p','supervised');
 insert into project_execution_policies values('u','p',false);`);
    for (const file of [
      "0033_project_budgets",
      "0034_project_schedules",
      "0047_credential_recovery",
      "0048_restored_policy_review",
      "0049_budget_day",
    ])
      await db.exec(
        await readFile(new URL("../../../migrations/" + file + ".sql", import.meta.url), "utf8"),
      );
    await db.exec(
      "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values('s','u','p','sealed',1440,now()-interval '49 hours')",
    );
    const run = (jobId = "job", userId = "u", revision = "2", cap = 1) =>
      enqueueOccurrence(
        async (sql, params) => (await db.query<Record<string, unknown>>(sql, params)).rows,
        {
          id: "s",
          userId,
          projectId: "p",
          jobId,
          revision,
          cap,
          instruction: "sealed",
          payload: "sealed",
        },
      );
    assert.equal(await run(), false);
    await db.exec("update project_execution_policies set allow_background_jobs=true");
    assert.equal(await run(), false);
    await db.exec("delete from project_autonomy_policies");
    assert.equal(await run("job", "other"), false);
    assert.equal(await run("job", "u", "1"), false);
    assert.equal(await run("job", "u", "2", 0), false);
    await db.exec(
      "insert into project_budgets(user_id,project_id,daily_tokens,used_tokens) values('u','p',100,100)",
    );
    assert.equal(await run(), false);
    await db.exec("update project_budgets set used_tokens=0");
    assert.deepEqual(await Promise.all([run(), run("other")]), [true, false]);
    assert.equal(
      (
        await db.query(
          "select id from project_schedules where next_run between now()+interval '22 hours' and now()+interval '24 hours'",
        )
      ).rows.length,
      1,
    );
    await db.exec("update project_schedules set next_run=now()");
    assert.equal(await run("next", "u", "2", 2), false);
    await db.exec("update user_jobs set status='done'; update project_schedules set enabled=false");
    assert.equal(await run("next"), false);
    await db.exec("update project_schedules set enabled=true");
    assert.equal(await run("next"), true);
    await db.exec("delete from user_projects");
    assert.equal((await db.query("select * from project_schedules")).rows.length, 0);
  } finally {
    await db.close();
  }
});

test("the scheduler flags only live jobs for the matching owner and skips seen schedules", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table project_schedules(id text primary key, user_id text, project_id text,
        instruction text, enabled boolean default true, next_run timestamptz default now(), checked_at timestamptz);
      create table user_jobs(schedule_id text,user_id text,status text);
      insert into project_schedules(id,user_id)
        select id,'a' from unnest(array['idle','done','queued','paused','running','other']) as id;
      insert into user_jobs values ('done','a','done'), ('queued','a','queued'),
        ('paused','a','paused'), ('running','a','running'), ('other','b','running');
      update project_schedules set next_run=now()+interval '1 day' where id='queued';
    `);
    const batch = async (seen: string[]) =>
      (await db.query<{ id: string; has_active: boolean }>(scheduleBatchSql, [seen, 10])).rows;
    const rows = await batch([]);
    assert.deepEqual(Object.fromEntries(rows.map((r) => [r.id, r.has_active])), {
      idle: false,
      done: false,
      other: false,
      queued: true,
      paused: true,
      running: true,
    });
    assert.deepEqual(await batch(rows.map((r) => r.id)), []);
  } finally {
    await db.close();
  }
});
