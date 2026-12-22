import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("project budgets reserve across workers, reset at UTC midnight and isolate job slots", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
 create table user_projects(user_id text,id text,primary key(user_id,id));
 create table user_jobs(user_id text,project_id text,status text);
 insert into user_projects values ('u','a'),('u','b');
 insert into user_jobs values ('u','a','running'),('u','a','queued');
 `);
    const migration = await readFile(
      new URL("../../../migrations/0033_project_budgets.sql", import.meta.url),
      "utf8",
    );
    await db.exec(migration);
    await db.exec(migration);
    await db.exec(
      "insert into project_budgets(user_id,project_id,daily_tokens,daily_cents,parallel_jobs) values('u','a',100,10,1)",
    );
    await db.exec(
      await readFile(new URL("../../../migrations/0049_budget_day.sql", import.meta.url), "utf8"),
    );
    const reserve = async (tokens: number, cents: number | null, project = "a", owner = "u") =>
      (
        await db.query<{ ok: boolean }>(
          "select reserve_project_call($1,$2,$3,$4) is not null as ok",
          [owner, project, tokens, cents],
        )
      ).rows[0]?.ok;
    assert.deepEqual((await Promise.all([reserve(60, 5), reserve(60, 5)])).sort(), [false, true]);
    assert.equal(await reserve(40, 6), false);
    assert.equal(await reserve(40, 5), true);
    assert.equal(await reserve(1, 0), false);
    assert.equal(await reserve(200, 50, "b"), true);
    await assert.rejects(reserve(1, 1, "a", "stranger"));
    await assert.rejects(reserve(1, null));
    await db.exec("update project_budgets set usage_day=(now() at time zone 'UTC')::date-1");
    assert.equal(await reserve(100, 10), true);
    const slot = async () =>
      (await db.query<{ ok: boolean }>("select project_job_slot('u','a') as ok")).rows[0]?.ok;
    assert.equal(await slot(), false);
    await db.exec("update user_jobs set status='done' where status='running'");
    assert.equal(await slot(), false);
    await db.exec("update project_budgets set usage_day=(now() at time zone 'UTC')::date-1");
    assert.equal(await slot(), true);
    await db.exec("insert into user_jobs values ('u','a','running')");
    assert.equal(await slot(), false);
    // A call that waited across midnight finds the row already on the next day.
    // It must count against that day, not clear it and move the date back.
    await db.exec(
      "update user_jobs set status='done'; update project_budgets set usage_day=(now() at time zone 'UTC')::date+1,used_tokens=100,used_cents=0 where project_id='a'",
    );
    assert.equal(await reserve(1, 0), false);
    assert.equal(await slot(), false);
    assert.deepEqual(
      (
        await db.query(
          "select usage_day-(now() at time zone 'UTC')::date as ahead,used_tokens::int as used from project_budgets where project_id='a'",
        )
      ).rows,
      [{ ahead: 1, used: 100 }],
    );
    await db.exec("delete from user_projects where id='a'");
    assert.equal(
      (await db.query("select * from project_budgets where project_id='a'")).rows.length,
      0,
    );
  } finally {
    await db.close();
  }
});
