import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("account purge is atomic, covers the complete schema, and preserves another owner's data", async () => {
  const db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  try {
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
      await db.exec(await readFile(new URL(file, dir), "utf8"));
    await db.exec("insert into billing_orgs(id) values ('shared-org')");
    // Both people own same-name projects and both scoped and unassigned work.
    for (const owner of ["a", "b"]) {
      const p = "prj_" + owner;
      await db.exec(`
        insert into "user" ("id","name","email","emailVerified") values ('${owner}','Same','${owner}@example.test',true);
        insert into "session" ("id","expiresAt","token","updatedAt","userId")
          values ('session-${owner}',now()+interval '1 day','token-${owner}',now(),'${owner}');
        insert into "account" ("id","accountId","providerId","userId","updatedAt")
          values ('auth-${owner}','account-${owner}','test','${owner}',now());
        insert into "verification" ("id","identifier","value","expiresAt")
          values ('verify-${owner}','${owner}@example.test','code',now()+interval '1 day');
        insert into user_settings(user_id,grok_key,billing_org_id) values ('${owner}','fixture-key','shared-org');
        insert into billing_org_members(org_id,user_id,role) values ('shared-org','${owner}','member');
        insert into staff_roles(user_id,role) values ('${owner}','support');
        insert into admin_audit_log(actor_user_id,actor_email,actor_role,action,target_type,target_id)
          values ('${owner}','${owner}@example.test','owner','staff.role.grant','user','${owner}');
        insert into user_workspaces(user_id,name,files) values ('${owner}','Legacy','{"old.ts":"old"}');
        insert into user_projects(id,user_id,name) values ('${p}','${owner}','Same name');
        insert into project_workspaces(user_id,project_id,files) values ('${owner}','${p}','{"app.ts":"fixture"}');
        insert into user_agents(id,user_id,name,kind,endpoint,token_enc)
          values ('agent-${owner}','${owner}','Agent','acp','https://example.test','fixture');
        insert into agent_tokens(id,user_id,name,token_hash,hint)
          values ('mcp-${owner}','${owner}','Agent','hash-${owner}','hint');
        insert into hosted_check_repos(id,user_id,repo_id,repo) values ('hosted-${owner}','${owner}',1,'org/repo');
        insert into hosted_check_pulls(repo_row,number,run_id,state) values ('hosted-${owner}',1,'run','success');
        insert into user_bots(id,user_id,name,repo) values ('bot-${owner}','${owner}','Bot','org/repo');
        insert into user_bot_chats(bot_id,user_id,entries) values ('bot-${owner}','${owner}','[]');
        insert into user_bot_memory(id,user_id,bot_id,text) values ('note-${owner}','${owner}','bot-${owner}','Fixture');
        insert into user_my_bot(user_id,name,mascot) values ('${owner}','My bot','{}');
        insert into user_autonomy_policies(user_id,mode) values ('${owner}','manual');
        insert into project_autonomy_policies(user_id,project_id) values ('${owner}','${p}');
        insert into project_execution_policies(user_id,project_id) values ('${owner}','${p}');
        insert into project_execution_policy_events(user_id,project_id,allow_scripts,allow_external_network,allow_mcp,allow_background_jobs)
          values ('${owner}','${p}',true,false,true,true);
        insert into project_budgets(user_id,project_id,daily_tokens) values ('${owner}','${p}',100);
        insert into project_second_models(user_id,project_id,source) values ('${owner}','${p}','openai');
        insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run)
          values ('schedule-${owner}','${owner}','${p}','Fixture',15,now());
        insert into project_agent_teams(id,user_id,project_id,definition)
          values ('team-${owner}','${owner}','${p}','Fixture');
        insert into project_agent_memory(user_id,project_id,sealed_notes)
          values ('${owner}','${p}','Fixture');
        insert into sandbox_execution_approvals(id,user_id,project_id,script,script_sha256,workspace_sha256,hosts,expires_at)
          values ('approval-project-${owner}','${owner}','${p}','test','hash','hash',array['outside.test'],now()+interval '5 minutes'),
                 ('approval-local-${owner}','${owner}',null,'test','hash','hash',array['outside.test'],now()+interval '5 minutes');
        insert into user_jobs(id,user_id,project_id,kind,instruction,status)
          values ('running-${owner}','${owner}','${p}','composer','fixture','running'),
                 ('local-${owner}','${owner}',null,'composer','fixture','paused'),
                 ('done-${owner}','${owner}','${p}','composer','fixture','done');
        insert into job_notification_reads(event_id)
          select id from user_job_events where user_id='${owner}' and event='completed';
        insert into rate_limit_counts(key,window_start,hits) values ('save:${owner}',1,1);
      `);
    }
    await db.exec(`
      insert into rate_limit_counts(key,window_start,hits) values ('save:a-extra',1,1),('demo:dev-user',1,1);
      insert into event_counts(day,event,n) values (current_date,'fixture',1);
      create function reject_fixture_delete() returns trigger language plpgsql as $$
      begin raise exception 'test rollback'; end; $$;
      create trigger reject_fixture_delete before delete on user_settings
        for each row execute function reject_fixture_delete();
    `);
    const tables = (
      await db.query<{ table_name: string }>(
        "select table_name from information_schema.columns where table_schema='public' and column_name='user_id' order by table_name",
      )
    ).rows.map((row) => row.table_name);
    async function ownerCount(table: string, owner: string) {
      return Number(
        (
          await db.query<{ n: string | number }>(
            `select count(*) as n from "${table}" where user_id=$1`,
            [owner],
          )
        ).rows[0]!.n,
      );
    }
    const before = new Map<string, [number, number]>();
    for (const table of tables) {
      const a = await ownerCount(table, "a");
      const b = await ownerCount(table, "b");
      assert.ok(a > 0 && b > 0, `fixture covers ${table}`);
      before.set(table, [a, b]);
    }
    await assert.rejects(
      db.query("select * from aperture_purge_account($1)", ["a"]),
      /test rollback/,
    );
    assert.equal(
      (await db.query<{ deleted: boolean }>("select aperture_account_deleted('a') as deleted"))
        .rows[0]!.deleted,
      false,
    );
    for (const [table, [a, b]] of before) {
      assert.equal(await ownerCount(table, "a"), a, `rollback ${table}`);
      assert.equal(await ownerCount(table, "b"), b);
    }
    assert.equal((await db.query("select * from job_notification_reads")).rows.length, 2);
    await db.exec("drop trigger reject_fixture_delete on user_settings");
    const deleted = await db.query<{ job_id: string }>("select * from aperture_purge_account($1)", [
      "a",
    ]);
    assert.deepEqual(deleted.rows.map((r) => r.job_id).sort(), ["local-a", "running-a"]);
    for (const [table, [, b]] of before) {
      assert.equal(await ownerCount(table, "a"), 0, `delete ${table}`);
      assert.equal(await ownerCount(table, "b"), b, `retain ${table}`);
    }
    for (const table of ["session", "account"]) {
      assert.deepEqual((await db.query(`select "userId" from "${table}"`)).rows, [{ userId: "b" }]);
    }
    assert.deepEqual((await db.query('select "id" from "user"')).rows, [{ id: "b" }]);
    assert.deepEqual((await db.query('select "identifier" from "verification"')).rows, [
      { identifier: "b@example.test" },
    ]);
    assert.equal((await db.query("select * from job_notification_reads")).rows.length, 1);
    assert.deepEqual((await db.query("select key from rate_limit_counts order by key")).rows, [
      { key: "demo:dev-user" },
      { key: "save:a-extra" },
      { key: "save:b" },
    ]);
    assert.equal((await db.query("select * from billing_orgs")).rows.length, 1);
    assert.equal((await db.query("select * from event_counts")).rows.length, 1);
    assert.deepEqual((await db.query("select * from aperture_purge_account($1)", ["a"])).rows, []);
    assert.deepEqual(
      (
        await db.query(
          "select aperture_account_deleted('a') as a, aperture_account_deleted('b') as b",
        )
      ).rows,
      [{ a: true, b: false }],
    );
    const guarded = (
      await db.query<{ event_object_table: string }>(
        "select distinct event_object_table from information_schema.triggers where trigger_name='account_owner_write_fence' and event_object_schema='public' order by event_object_table",
      )
    ).rows.map((r) => r.event_object_table);
    assert.deepEqual(guarded, tables, "all current user_id tables need an account fence");

    // Direct late requests and an old worker's upsert cannot resurrect an
    // account even if they missed the HTTP session check.
    for (const attempt of [
      "insert into user_settings(user_id) values ('a') on conflict (user_id) do nothing",
      "insert into user_projects(id,user_id,name) values ('late','a','Late')",
      "insert into user_jobs(id,user_id,kind,instruction,status) values ('late','a','composer','test','queued')",
      "insert into sandbox_execution_approvals(id,user_id,script,script_sha256,workspace_sha256,hosts,expires_at) values ('late','a','test','hash','hash',array['outside.test'],now())",
      "insert into rate_limit_counts(key,window_start,hits) values ('save:a',2,1)",
      "update user_settings set user_id='a' where user_id='b'",
      "update rate_limit_counts set key='save:a' where key='save:b'",
      `insert into "user" ("id","name","email","emailVerified") values ('a','Late','new@example.test',true)`,
    ])
      await assert.rejects(db.exec(attempt), /Account has been deleted/);
    assert.deepEqual((await db.query("select user_id from user_settings")).rows, [
      { user_id: "b" },
    ]);
    // Only the one-way digest is retained; a new account ID can sign up.
    const ledger = await db.query(
      "select encode(owner_hash,'hex') as hash from account_deletion_fences",
    );
    assert.deepEqual(ledger.rows, [
      { hash: "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb" },
    ]);
    await db.exec(`
      insert into "user" ("id","name","email","emailVerified") values ('new-id','New','a@example.test',true);
      insert into user_settings(user_id) values ('new-id'),('dev-user'),('visitor:00000000-0000-4000-8000-000000000000');
    `);
    assert.equal((await db.query("select * from user_settings")).rows.length, 4);
    await assert.rejects(
      db.query("select * from aperture_purge_account($1)", ["dev-user"]),
      /cannot be deleted/,
    );
    await assert.rejects(
      db.query("select * from aperture_purge_account($1)", [
        "visitor:00000000-0000-4000-8000-000000000000",
      ]),
      /cannot be deleted/,
    );
    assert.equal((await db.query("select * from account_deletion_fences")).rows.length, 1);
  } finally {
    await db.close();
  }
});
