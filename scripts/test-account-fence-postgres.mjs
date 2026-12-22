/**
 * Real PostgreSQL rehearsal, not a production migration entry point.
 * Run only against the dedicated loopback CI service database.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

const url = new URL(process.env.APERTURE_FENCE_TEST_DATABASE_URL ?? "postgresql://invalid");
if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
  url.pathname !== "/aperture_fence_test" ||
  url.search ||
  url.hash
) {
  throw new Error("Use a dedicated loopback PostgreSQL database named aperture_fence_test.");
}
const dir = new URL("../migrations/", import.meta.url);
const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
const suffix = randomBytes(6).toString("hex");
const clients = [];
const schemas = [];
async function connect(schema) {
  const client = new pg.Client({ connectionString: url.href, statement_timeout: 15000 });
  await client.connect();
  clients.push(client);
  if (schema) await client.query(`set search_path to "${schema}"`);
  return client;
}
const admin = await connect();
async function schemaFor(label) {
  const name = `fence_${label}_${suffix}`;
  await admin.query(`create schema "${name}"`);
  schemas.push(name);
  const client = await connect(name);
  await client.query("create table _migrations(name text primary key)");
  return { name, client };
}
async function apply(client, migrations) {
  for (const file of migrations) {
    await client.query("begin");
    try {
      await client.query(await readFile(new URL(file, dir), "utf8"));
      await client.query("insert into _migrations(name) values ($1)", [file]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw new Error(`Migration ${file} failed`, { cause: error });
    }
  }
}
async function seed(client, id) {
  await client.query(
    'insert into "user" ("id","name","email","emailVerified") values ($1,$1,$2,true)',
    [id, `${id}@example.test`],
  );
  await client.query("insert into user_settings(user_id) values ($1)", [id]);
}
async function scalar(client, text, params = []) {
  const { rows } = await client.query(text, params);
  return Object.values(rows[0])[0];
}
async function checkMigrationLedger(client) {
  assert.deepEqual(
    (await client.query("select name from _migrations order by name")).rows.map((r) => r.name),
    files,
  );
}
const purge = (client, id) => client.query("select * from aperture_purge_account($1)", [id]);
const deleted = (client, id) => scalar(client, "select aperture_account_deleted($1)", [id]);
try {
  console.log("PostgreSQL", await scalar(admin, "show server_version"));
  // Fresh schema, and the actual migration sequence starting from the audited
  // main database shape (0001–0024) with a legacy workspace and a second owner.
  const fresh = await schemaFor("fresh");
  await apply(fresh.client, files);
  await checkMigrationLedger(fresh.client);
  const upgrade = await schemaFor("upgrade");
  const old = files.filter((f) => Number(f.slice(0, 4)) <= 24);
  await apply(upgrade.client, old);
  await seed(upgrade.client, "former");
  await seed(upgrade.client, "other");
  await upgrade.client.query(
    "insert into user_workspaces(user_id,name,files) values ('former','Legacy','{\"old.ts\":\"keep\"}')",
  );
  await apply(upgrade.client, files.slice(old.length));
  await checkMigrationLedger(upgrade.client);
  assert.deepEqual(
    await scalar(upgrade.client, "select files from project_workspaces where user_id='former'"),
    { "old.ts": "keep" },
  );
  await purge(upgrade.client, "former");
  assert.equal(await deleted(upgrade.client, "former"), true);
  assert.equal(await scalar(upgrade.client, "select count(*) from user_projects"), "0");
  assert.equal(await scalar(upgrade.client, "select user_id from user_settings"), "other");
  console.log("Fresh and released-schema upgrade passed.");

  const writer = fresh.client;
  const deleter = await connect(fresh.name);
  const late = await connect(fresh.name);
  await seed(writer, "race");
  await seed(writer, "other");
  await writer.query("begin");
  await writer.query("insert into user_projects(id,user_id,name) values ('first','race','First')");
  // Deletion must wait until this previously admitted writer commits. Observe
  // the actual lock waiter instead of relying on timing or promise order.
  const pid = await scalar(deleter, "select pg_backend_pid()");
  const deletion = purge(deleter, "race").then(
    (result) => ({ result }),
    (error) => ({ error }),
  );
  try {
    let waiting = false;
    for (let i = 0; i < 100; i++) {
      waiting = await scalar(
        admin,
        "select exists(select 1 from pg_locks where pid=$1 and locktype='advisory' and not granted)",
        [pid],
      );
      if (waiting) break;
      await delay(25);
    }
    assert.equal(waiting, true, "deletion must wait for the writer's transaction");
    await writer.query("commit");
  } catch (error) {
    await writer.query("rollback");
    throw error;
  }
  const done = await deletion;
  if (done.error) throw done.error;
  assert.equal(await deleted(late, "race"), true);
  assert.equal(await scalar(late, "select count(*) from user_projects where user_id='race'"), "0");
  for (const q of [
    "insert into user_settings(user_id) values ('race')",
    "insert into user_projects(id,user_id,name) values ('late','race','Late')",
    "insert into user_jobs(id,user_id,kind,instruction,status) values ('late','race','composer','late','queued')",
    "insert into rate_limit_counts(key,window_start,hits) values ('save:race',1,1)",
  ]) {
    await assert.rejects(late.query(q), { code: "PFD01" });
  }
  assert.equal(
    (await late.query("update user_settings set plan='free' where user_id='race'")).rowCount,
    0,
    "late billing updates cannot recreate a row",
  );
  // Holding the deletion transaction open tests the opposite ordering:
  // a late writer fails fast, even before the fence is visible to other readers.
  await seed(writer, "rollback");
  await deleter.query("begin");
  await purge(deleter, "rollback");
  assert.equal(await deleted(late, "rollback"), false);
  await assert.rejects(
    late.query(
      "insert into user_projects(id,user_id,name) values ('blocked','rollback','Blocked')",
    ),
    { code: "PFD02" },
  );
  // Other owners and shared counters are independent during deletion.
  await late.query("insert into user_projects(id,user_id,name) values ('other','other','Other')");
  await late.query(
    "insert into rate_limit_counts(key,window_start,hits) values ('demo:dev-user',1,1)",
  );
  await deleter.query("rollback");
  assert.equal(await deleted(late, "rollback"), false);
  await late.query(
    "insert into user_projects(id,user_id,name) values ('after','rollback','After')",
  );
  await purge(deleter, "rollback");
  assert.equal(await deleted(late, "rollback"), true);
  assert.equal(
    await scalar(late, "select count(*) from user_projects where user_id='rollback'"),
    "0",
  );
  assert.equal(await scalar(late, "select count(*) from user_projects where user_id='other'"), "1");
  assert.equal(await scalar(late, "select count(*) from rate_limit_counts"), "1");
  // Two separate app instances compete for a durable payment operation.
  // Exactly one wins; even very old claims never self-expire.
  await seed(writer, "billing");
  const claim = (client, id, kind) =>
    scalar(client, "select aperture_claim_billing_operation($1,$2,$3)", ["billing", id, kind]);
  const winners = await Promise.all([
    claim(writer, "checkout", "checkout"),
    claim(late, "delete", "delete"),
  ]);
  assert.equal(winners.filter(Boolean).length, 1, "exactly one billing claim wins");
  const winner = winners[0] ? "checkout" : "delete";
  await writer.query(
    "update user_settings set billing_operation_started_at=now()-interval '1 day' where user_id='billing'",
  );
  assert.equal(await claim(deleter, "other", "change"), false);
  await assert.rejects(
    deleter.query("select * from aperture_prepare_claimed_account_deletion('billing','wrong')"),
    /claim has changed/,
  );
  // Simulate reconciliation only in this test schema, not a production retry.
  await writer.query(
    "update user_settings set billing_operation_id=null,billing_operation_kind=null,billing_operation_started_at=null where user_id='billing' and billing_operation_id=$1",
    [winner],
  );
  assert.equal(await claim(deleter, "settled-delete", "delete"), true);
  assert.equal(
    (
      await late.query(
        "update user_settings set billing_subscription_id='late' where user_id='billing' and billing_operation_kind is distinct from 'delete'",
      )
    ).rowCount,
    0,
  );
  await assert.rejects(
    deleter.query("select * from aperture_purge_claimed_account('billing','settled-delete')"),
    /journal authorization is required/,
  );
  await deleter.query(
    "select * from aperture_prepare_claimed_account_deletion('billing','settled-delete')",
  );
  assert.equal(await deleted(late, "billing"), true);
  await assert.rejects(
    late.query("update user_settings set plan='hobby' where user_id='billing'"),
    { code: "PFD01" },
  );
  await deleter.query(
    "select * from aperture_complete_journaled_account_deletion('billing','settled-delete','local-preview',0,0)",
  );
  assert.equal(await deleted(late, "billing"), true);
  console.log("Concurrent billing claims and claimed deletion passed.");
  console.log("Both writer/deletion orderings, rollback and owner isolation passed.");
} finally {
  // Only our randomly named schemas, in the explicitly dedicated database.
  for (const client of clients.slice(1)) {
    await client.query("rollback").catch(() => undefined);
    await client.end();
  }
  for (const name of schemas) await admin.query(`drop schema "${name}" cascade`);
  await admin.end();
}
