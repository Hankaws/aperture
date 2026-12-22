/**
 * PostgreSQL 16 backup/restore rehearsal against a dedicated CI service only.
 * The source and each restore are freshly generated database names. The
 * driver never invokes the app, provider APIs, or a user's configured DB.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import pg from "pg";
import { readFile } from "node:fs/promises";
import {
  ownerDigest,
  readDeletionJournalSnapshot,
  remoteDeletionJournal,
} from "../src/lib/account/deletion-journal.ts";
import { recoveryTarget, rehearseRecovery } from "./recovery-fixture.mjs";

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

async function main() {
  try {
    await admin.connect();
    assert.match((await admin.query("show server_version")).rows[0].server_version, /^16\./);
    assert.match(tool(["pg_dump", "--version"]).toString(), /PostgreSQL\) 16\./);
    await verifyJournalConcurrency();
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
    console.log("PostgreSQL 16 disposable backup and recovery rehearsal passed.");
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
