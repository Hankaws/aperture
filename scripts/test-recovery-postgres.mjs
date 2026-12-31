/**
 * PostgreSQL 16/18 backup/restore rehearsal against a dedicated CI service only.
 * The source and each restore are freshly generated database names. The
 * driver never invokes the app, provider APIs, or a user's configured DB.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { Kysely, sql as kyselySql } from "kysely";
import { assertRuntimeDatabase, checkoutRuntimeConnection } from "../src/lib/runtime-database.ts";
import {
  createRuntimePostgresPool,
  runtimeAuthDialect,
} from "../src/lib/runtime-postgres.server.ts";
import { readFile } from "node:fs/promises";
import {
  ownerDigest,
  readDeletionJournalSnapshot,
  remoteDeletionJournal,
} from "../src/lib/account/deletion-journal.ts";
import { recoveryTarget, rehearseRecovery } from "./recovery-fixture.mjs";
import { postgresMajor, requireServerMajor, requireToolMajor } from "./postgres-major.mjs";
import { assertRestoreIsolation } from "../src/lib/account/isolated-recovery.ts";

const { url, container } = recoveryTarget(process.env);
const suffix = randomBytes(12).toString("hex");
let next = 0;
const owned = new Map();
const admin = new pg.Client({ connectionString: url.href, statement_timeout: 30_000 });

function tool(args, input) {
  const result = spawnSync(
    "docker",
    ["exec", "-i", "-e", "PGPASSWORD=local_ci_only", container, ...args],
    { input, maxBuffer: 32 * 1024 * 1024, timeout: 60_000 },
  );
  // Do not report stderr/stdout that may contain archive contents or SQL data.
  assert(!result.error && result.status === 0, `${args[0]} failed in disposable service`);
  return result.stdout;
}

const options = (name) => [
  "--host=127.0.0.1",
  "--port=5432",
  "--username=aperture_test",
  "--no-password",
  "--dbname=" + name,
];
async function disposable() {
  const name = `recovery_${suffix}_${++next}`;
  const target = new URL(url.href);
  target.pathname = "/" + name;
  await admin.query('create database "' + name + '" template template0');
  const client = new pg.Client({ connectionString: target.href, statement_timeout: 30_000 });
  owned.set(name, client);
  await client.connect();
  return {
    name,
    query: (sql, params) => client.query(sql, params),
    exec: (sql) => client.query(sql),
  };
}
async function destroy(db) {
  const client = owned.get(db.name);
  assert(client, "Refusing to drop a database not created by this rehearsal");
  await client.end();
  await admin.query('drop database "' + db.name + '" with (force)');
  owned.delete(db.name);
}

async function verifyJournalConcurrency() {
  const db = await disposable();
  const target = new URL(url.href);
  target.pathname = "/" + db.name;
  const peer = new pg.Client({ connectionString: target.href, statement_timeout: 30000 });
  try {
    await db.exec(await readFile(new URL("../ops/deletion-ledger.sql", import.meta.url), "utf8"));
    const ledgerId = (await db.query("select ledger_id::text from aperture_deletion_journal.state"))
      .rows[0].ledger_id;
    await peer.connect();
    const q1 = { query: async (text, args) => (await db.query(text, args)).rows };
    const q2 = { query: async (text, args) => (await peer.query(text, args)).rows };
    const a = remoteDeletionJournal(q1, ledgerId, 0n);
    const b = remoteDeletionJournal(q2, ledgerId, 0n);
    const same = await Promise.all([a.append(ownerDigest("same")), b.append(ownerDigest("same"))]);
    assert.deepEqual(
      same.map((r) => r.sequence),
      ["1", "1"],
    );
    const distinct = await Promise.all([
      a.append(ownerDigest("left")),
      b.append(ownerDigest("right")),
    ]);
    assert.deepEqual(distinct.map((r) => r.sequence).sort(), ["2", "3"]);
    await peer.query("begin");
    assert.equal((await b.append(ownerDigest("rolled-back"))).sequence, "4");
    await peer.query("rollback");
    assert.equal(await a.probe(), 3n);
    const next = await a.append(ownerDigest("after-rollback"));
    assert.equal(next.sequence, "4");
    const snapshot = await readDeletionJournalSnapshot(q1, ledgerId, "4");
    assert.equal(snapshot.hashes.length, 4);
    assert(!snapshot.hashes.includes(ownerDigest("rolled-back")));
    console.log(
      "Independent journal: concurrent deduplication, rollback and contiguous checkpoint passed.",
    );
  } finally {
    try {
      await peer.end();
    } finally {
      await destroy(db);
    }
  }
}

// Exercise the live catalog/role/connection gate independently of the replay
// fixture. Only generated databases/role names and synthetic credentials.
async function verifyRestoreIsolation() {
  const database = "aperture_recovery_" + suffix;
  const role = "aperture_recovery_operator_" + suffix.slice(0, 16);
  const other = "aperture_recovery_peer_" + suffix.slice(0, 16);
  const marker = randomUUID();
  const password = randomBytes(32).toString("hex");
  const identity = { database, role, marker };
  const target = new URL(url.href);
  target.pathname = "/" + database;
  target.username = role;
  target.password = password;
  const qid = (name) => '"' + name + '"'; // only generated names
  let createdRole = false;
  let createdOther = false;
  let createdDatabase = false;
  let client;
  let peer;
  try {
    await admin.query("create role " + qid(role) + " login password '" + password + "'");
    createdRole = true;
    await admin.query("create role " + qid(other) + " login");
    createdOther = true;
    await admin.query(
      "create database " + qid(database) + " owner " + qid(role) + " template template0",
    );
    createdDatabase = true;
    client = new pg.Client({ connectionString: target.href, statement_timeout: 30000 });
    await client.connect();
    const sql = { query: async (text, args) => (await client.query(text, args)).rows };
    await assert.rejects(assertRuntimeDatabase(client), { code: "PFR01" });
    await assert.rejects(assertRestoreIsolation(sql, identity), /not verified/);
    await admin.query(
      "comment on database " + qid(database) + " is 'aperture-isolated-recovery:" + marker + "'",
    );
    // Default PUBLIC CONNECT must still block.
    await assert.rejects(assertRestoreIsolation(sql, identity), /not verified/);
    await admin.query("revoke connect on database " + qid(database) + " from public");
    await assertRestoreIsolation(sql, identity);
    await client.query("begin read only");
    try {
      await assertRestoreIsolation(sql, identity);
    } finally {
      await client.query("rollback");
    }
    await assert.rejects(
      assertRestoreIsolation(sql, { ...identity, marker: randomUUID() }),
      /not verified/,
    );
    await admin.query("grant connect on database " + qid(database) + " to " + qid(other));
    await assert.rejects(assertRestoreIsolation(sql, identity), /not verified/);
    await admin.query("revoke connect on database " + qid(database) + " from " + qid(other));
    peer = new pg.Client({ connectionString: target.href, statement_timeout: 30000 });
    await peer.connect();
    await assert.rejects(assertRestoreIsolation(sql, identity), /not verified/);
    await peer.end();
    peer = undefined;
    await assertRestoreIsolation(sql, identity);
    console.log(
      "Isolated recovery gate: marker, ownership, CONNECT grants and second connection checked.",
    );
  } finally {
    await peer?.end();
    await client?.end();
    if (createdDatabase) await admin.query("drop database " + qid(database) + " with (force)");
    if (createdOther) await admin.query("drop role " + qid(other));
    if (createdRole) await admin.query("drop role " + qid(role));
  }
}

/** Real PostgreSQL verifies both pool adapters, a warm client, atomic auth
 * transactions, and the deploy migrator. Fixtures own the DB/credentials. */
async function verifyRuntimeDatabaseGuard() {
  const db = await disposable();
  const target = new URL(url.href);
  target.pathname = "/" + db.name; // normal generated name, not recovery namespace
  const pool = createRuntimePostgresPool(target.href);
  const authDb = new Kysely({ dialect: runtimeAuthDialect(target.href) });
  let warm;
  try {
    await db.exec("create table fixture_runtime_guard(value int not null)");
    warm = await checkoutRuntimeConnection(pool);
    await warm.query("insert into fixture_runtime_guard values(1)");
    await authDb.transaction().execute(async (trx) => {
      await kyselySql`insert into fixture_runtime_guard values(2)`.execute(trx);
    });
    await assert.rejects(
      authDb.transaction().execute(async (trx) => {
        await kyselySql`insert into fixture_runtime_guard values(3)`.execute(trx);
        throw new Error("fixture rollback");
      }),
      /fixture rollback/,
    );
    const before = (await db.query("select value from fixture_runtime_guard order by value")).rows;
    assert.deepEqual(before, [{ value: 1 }, { value: 2 }]);
    // Simulate a mistakenly routed/marked restore even without the reserved
    // database name. This comment is on our disposable DB, never a live DB.
    await admin.query(
      'comment on database "' + db.name + "\" is 'aperture-isolated-recovery:" + randomUUID() + "'",
    );
    await assert.rejects(warm.query("insert into fixture_runtime_guard values(4)"), {
      code: "PFR01",
    });
    warm.release();
    warm = undefined;
    const connection = await checkoutRuntimeConnection(pool);
    try {
      await assert.rejects(connection.query("select * from fixture_runtime_guard"), {
        code: "PFR01",
      });
    } finally {
      connection.release();
    }
    await assert.rejects(kyselySql`insert into fixture_runtime_guard values(5)`.execute(authDb), {
      code: "PFR01",
    });

    // The actual deploy-time migrator must refuse before creating the
    // migration ledger. Child gets only fixture credentials and path, not
    // inherited app/provider configuration.
    const migration = spawnSync(
      process.execPath,
      ["--experimental-strip-types", "scripts/migrate.mjs"],
      {
        env: { PATH: process.env.PATH, DATABASE_URL: target.href },
        encoding: "utf8",
        timeout: 30_000,
        maxBuffer: 64 * 1024,
      },
    );
    assert(
      !migration.error && migration.status === 1,
      "Marked database did not refuse deployment migration",
    );
    assert(migration.stderr.includes("Aperture's database is not available right now."));
    assert(!migration.stderr.includes(target.password));
    assert.equal(
      (await db.query("select to_regclass('public._migrations') as migration")).rows[0].migration,
      null,
    );
    assert.deepEqual(
      (await db.query("select value from fixture_runtime_guard order by value")).rows,
      before,
    );
    console.log(
      "Runtime guard: normal app/auth transactions, warm and new connection denial, and deploy migration refusal passed.",
    );
  } finally {
    warm?.release();
    await Promise.all([pool.end(), authDb.destroy()]);
    await destroy(db);
  }
}

async function main() {
  try {
    await admin.connect();
    const major = postgresMajor(process.env.APERTURE_RECOVERY_TEST_PG_MAJOR || undefined);
    await requireServerMajor(admin, major, "Recovery service");
    for (const name of ["pg_dump", "pg_restore"])
      requireToolMajor(tool([name, "--version"]).toString(), major, name);
    await verifyJournalConcurrency();
    await verifyRestoreIsolation();
    await verifyRuntimeDatabaseGuard();
    await rehearseRecovery({
      create: disposable,
      export: async (db) => {
        assert(owned.has(db.name));
        const archive = tool([
          "pg_dump",
          ...options(db.name),
          "--format=custom",
          "--no-owner",
          "--no-privileges",
        ]);
        assert.equal(archive.subarray(0, 5).toString(), "PGDMP");
        return archive;
      },
      restore: async (bytes) => {
        assert.equal(bytes.subarray(0, 5).toString(), "PGDMP");
        const db = await disposable();
        tool(
          [
            "pg_restore",
            ...options(db.name),
            "--no-owner",
            "--no-privileges",
            "--single-transaction",
            "--exit-on-error",
          ],
          bytes,
        );
        return db;
      },
      destroy,
      log: (message) => console.log(message),
    });
    console.log(`PostgreSQL ${major} disposable backup and recovery rehearsal passed.`);
  } finally {
    // Also clean databases if a driver failed before handing them back to the fixture.
    try {
      const cleanup = await Promise.allSettled([...owned.keys()].map((name) => destroy({ name })));
      assert(
        cleanup.every((result) => result.status === "fulfilled"),
        "Could not clean a disposable database",
      );
    } finally {
      await admin.end();
    }
  }
}

main().catch(() => {
  console.error("Recovery rehearsal failed. Check the fixture stage and dedicated service health.");
  process.exitCode = 1;
});
