import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { enqueueOccurrence } from "../jobs/schedule.ts";
import { CREDENTIAL_FLOOR_ENV } from "../security/credential-floor.ts";
import { backgroundPolicy, confirmHeldSettings, heldSettings } from "./restored-policy.ts";
import { currentSecondModel, savedSecondModel, saveSecondModel } from "./second-model-store.ts";

const pg = new PGlite();
const sql = {
  query: async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows,
};
const recover = () =>
  pg.exec(
    `insert into credential_recovery(recovery_id,not_before) values (gen_random_uuid(),clock_timestamp())
     on conflict (singleton) do update set recovery_id=excluded.recovery_id, not_before=excluded.not_before`,
  );
const mode = async (project: string | null, owner = "ann") =>
  (await backgroundPolicy(sql, owner, project))?.mode;
async function confirmProject(id: string, owner = "ann") {
  const project = (await heldSettings(sql, owner)).projects.find((p) => p.id === id);
  assert.ok(project, id + " is waiting to be confirmed");
  return confirmHeldSettings(sql, owner, id, project.version);
}

before(async () => {
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const path of (await readdir(dir)).filter((p) => p.endsWith(".sql")).sort())
    await pg.exec(await readFile(new URL(path, dir), "utf8"));
});
after(() => pg.close());
beforeEach(async () => {
  delete process.env[CREDENTIAL_FLOOR_ENV];
  await pg.exec(`
    delete from credential_recovery; delete from user_projects;
    delete from user_autonomy_policies; delete from "user"; delete from account_deletion_fences;
    insert into "user"("id","name","email","emailVerified","createdAt") values
      ('ann','Ann','ann@example.test',true,now()-interval '9 days'),
      ('bob','Bob','bob@example.test',true,now()-interval '9 days');
    insert into user_projects(id,user_id,name,created_at) values
      ('prj_own','ann','Own',now()-interval '5 days'),
      ('prj_follows','ann','Follows',now()-interval '5 days'),
      ('prj_bob','bob','Bob',now()-interval '5 days');
    insert into user_autonomy_policies(user_id,mode,updated_at) values
      ('ann','autonomous',now()-interval '4 days');
    insert into project_autonomy_policies(user_id,project_id,mode) values ('ann','prj_own','autonomous');
    insert into project_budgets(user_id,project_id,daily_tokens) values ('ann','prj_own',9000);`);
});

test("without a recovery nothing is held and saved settings apply", async () => {
  assert.deepEqual(await heldSettings(sql, "ann"), { account: null, projects: [] });
  assert.deepEqual(await backgroundPolicy(sql, "ann", "prj_own"), {
    mode: "autonomous",
    allowBackgroundJobs: true,
    held: false,
  });
  assert.equal(await mode("prj_follows"), "autonomous");
  assert.equal(await mode(null), "autonomous");
  assert.equal(await mode("prj_bob", "bob"), "supervised");
  assert.equal(await backgroundPolicy(sql, "bob", "prj_own"), null, "another owner's project");
  assert.equal(await confirmHeldSettings(sql, "ann", null, "autonomous"), false);
});

test("a project has no second model until its own owner picks one", async () => {
  assert.deepEqual(await savedSecondModel(sql, "ann", "prj_own"), { source: null });
  assert.equal(await currentSecondModel(sql, "ann", "prj_own"), null);

  assert.equal(await saveSecondModel(sql, "bob", "prj_own", "openai"), false);
  assert.equal(await saveSecondModel(sql, "bob", "prj_own", null), false);
  assert.equal(await savedSecondModel(sql, "bob", "prj_own"), null, "another owner's project");
  assert.equal(await saveSecondModel(sql, "ann", "prj_own", "openai"), true);
  assert.deepEqual(await savedSecondModel(sql, "ann", "prj_own"), { source: "openai" });
  assert.equal(await currentSecondModel(sql, "bob", "prj_own"), null);
  assert.equal(await currentSecondModel(sql, "ann", "prj_follows"), null, "one project only");
  // A model on someone's own computer, or a name for Grok, is not one of the choices.
  for (const source of ["local", "hosted"])
    await assert.rejects(saveSecondModel(sql, "ann", "prj_own", source as never));

  assert.equal(await saveSecondModel(sql, "ann", "prj_own", null), true);
  assert.equal(await currentSecondModel(sql, "ann", "prj_own"), null);
});

test("after a recovery a project is Manual until its own owner confirms it", async () => {
  await recover();
  assert.deepEqual(await backgroundPolicy(sql, "ann", "prj_own"), {
    mode: "manual",
    allowBackgroundJobs: true,
    held: true,
  });
  const held = await heldSettings(sql, "ann");
  assert.deepEqual(held.projects.map((p) => p.id).sort(), ["prj_follows", "prj_own"]);
  const own = held.projects.find((p) => p.id === "prj_own")!;
  assert.equal(own.mode, "autonomous", "the owner sees what was saved, not what applies");
  assert.equal(own.dailyTokens, 9000);

  assert.equal(await confirmHeldSettings(sql, "bob", "prj_own", own.version), false);
  assert.equal(await mode("prj_own"), "manual");
  assert.equal(await confirmHeldSettings(sql, "ann", "prj_own", own.version), true);
  assert.equal(await mode("prj_own"), "autonomous");
  assert.equal(await mode("prj_follows"), "manual", "one confirmation covers one project");
  assert.equal(await mode("prj_bob", "bob"), "manual");

  await recover();
  assert.equal(await mode("prj_own"), "manual", "a later recovery asks again");
});

test("only the settings that were shown can be confirmed", async () => {
  await recover();
  const shown = (await heldSettings(sql, "ann")).projects.find((p) => p.id === "prj_own")!;
  await pg.exec("update project_budgets set daily_tokens=null where project_id='prj_own'");
  assert.equal(await confirmHeldSettings(sql, "ann", "prj_own", shown.version), false);
  assert.equal(await mode("prj_own"), "manual");
  assert.equal(await confirmProject("prj_own"), true);
  assert.equal(await mode("prj_own"), "autonomous");
});

test("a restored second model is shown, and gets no code before it is confirmed", async () => {
  assert.equal(await saveSecondModel(sql, "ann", "prj_own", "openai"), true);
  assert.equal(await currentSecondModel(sql, "ann", "prj_own"), "openai");
  await recover();
  assert.equal(await currentSecondModel(sql, "ann", "prj_own"), null);
  const held = (await heldSettings(sql, "ann")).projects;
  assert.equal(held.find((p) => p.id === "prj_follows")!.secondModel, null);
  const shown = held.find((p) => p.id === "prj_own")!;
  assert.equal(shown.secondModel, "openai");
  // Another one is another setting to confirm.
  await saveSecondModel(sql, "ann", "prj_own", "gemini");
  assert.equal(await confirmHeldSettings(sql, "ann", "prj_own", shown.version), false);
  assert.equal(await currentSecondModel(sql, "ann", "prj_own"), null);
  assert.equal(await confirmProject("prj_own"), true);
  assert.equal(await currentSecondModel(sql, "ann", "prj_own"), "gemini");
});

test("the restored account default needs its own confirmation, for new projects too", async () => {
  await recover();
  await pg.exec("insert into user_projects(id,user_id,name) values ('prj_new','ann','New')");
  assert.ok(!(await heldSettings(sql, "ann")).projects.some((p) => p.id === "prj_new"));
  assert.equal(await mode("prj_new"), "manual");
  assert.equal(await mode(null), "manual");
  assert.equal(await confirmProject("prj_follows"), true);
  assert.equal(await mode("prj_follows"), "manual", "it still follows an unconfirmed default");

  assert.equal(await confirmHeldSettings(sql, "ann", null, "supervised"), false);
  assert.equal(await confirmHeldSettings(sql, "ann", null, "autonomous"), true);
  for (const project of ["prj_new", "prj_follows", null])
    assert.equal(await mode(project), "autonomous");
  assert.equal((await heldSettings(sql, "ann")).account, null);

  // Someone who never saved a default confirms the built-in one.
  assert.deepEqual((await heldSettings(sql, "bob")).account?.mode, "supervised");
  assert.equal(await confirmHeldSettings(sql, "bob", null, "supervised"), true);
  assert.equal(await mode(null, "bob"), "supervised");
});

test("someone who signed up after the recovery has nothing to confirm", async () => {
  await recover();
  await pg.exec(`insert into "user"("id","name","email","emailVerified") values ('cat','Cat','cat@example.test',true);
    insert into user_projects(id,user_id,name) values ('prj_cat','cat','Cat')`);
  assert.deepEqual(await heldSettings(sql, "cat"), { account: null, projects: [] });
  assert.equal(await mode("prj_cat", "cat"), "supervised");
});

test("the operator's cutoff holds projects in a database with no recovery mark", async () => {
  process.env[CREDENTIAL_FLOOR_ENV] = new Date(Date.now() - 3_600_000).toISOString();
  assert.equal(await mode("prj_own"), "manual");
  assert.equal(await confirmProject("prj_own"), true);
  assert.equal(await mode("prj_own"), "autonomous");
  process.env[CREDENTIAL_FLOOR_ENV] = "last tuesday";
  await assert.rejects(backgroundPolicy(sql, "ann", "prj_own"));
});

test("a schedule switched back on does not run while its project is held", async () => {
  await pg.exec(`insert into project_workspaces(project_id,user_id) values ('prj_own','ann');
    insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run)
      values ('s','ann','prj_own','sealed',15,now()-interval '1 minute')`);
  await recover();
  const run = (jobId: string) =>
    enqueueOccurrence(sql.query, {
      id: "s",
      userId: "ann",
      projectId: "prj_own",
      revision: "1",
      jobId,
      cap: 1,
      instruction: "sealed",
      payload: "sealed",
    });
  assert.equal(await run("held"), false);
  const rolling = "select schedule_allowed('ann','prj_own','s') as ok";
  assert.equal((await sql.query<{ ok: boolean }>(rolling))[0]!.ok, false, "previous version");
  assert.equal(await confirmProject("prj_own"), true);
  assert.equal(await run("confirmed"), true);
});
