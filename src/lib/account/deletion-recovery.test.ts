import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { ownerDigest, remoteDeletionJournal, type JournalQuery } from "./deletion-journal.ts";
import {
  classifyDeletionRecovery,
  completePreparedDeletion,
  planPreparedDeletion,
  readPrimaryRecoveryObservation,
  sampleDeletionRecovery,
} from "./deletion-recovery.ts";

const sql = (db: PGlite): JournalQuery => ({
  query: async <T>(text: string, args?: unknown[]) => (await db.query<T>(text, args)).rows,
});
const ID = "4e6904d0-3518-4b6b-9177-309f561cfad1";

test("sample rejects mixed checkpoints, retries read-only, and alerts for redacted integrity problems", async () => {
  const hash = ownerDigest("private-owner");
  const otherHash = ownerDigest("journal-only");
  const observation = {
    binding: { ledger_id: ID, head: "1" },
    inventory: [
      {
        hash,
        fenced: true,
        has_owned_data: false,
        delete_claim: false,
        claim_age_seconds: null,
        active_work: false,
      },
    ],
  };
  const report = classifyDeletionRecovery(
    observation,
    { ledgerId: ID, head: "1", hashes: [otherHash] },
    300,
  );
  assert.equal(report.healthy, false);
  assert.equal(report.integrityBlocked, true);
  assert.equal(report.counts.completedFenceMissingJournal, 1);
  assert.equal(report.counts.journalMissingPrimaryFence, 1);
  assert(!JSON.stringify(report).includes(hash) && !JSON.stringify(report).includes(otherHash));
  assert.throws(() =>
    classifyDeletionRecovery(observation, { ledgerId: ID, head: "2", hashes: [otherHash] }, 300),
  );
  let headReads = 0;
  let primaryReads = 0;
  const journal = {
    query: async <T>(text: string) => {
      if (text.includes("last_sequence")) {
        headReads++;
        return [{ ledger_id: ID, head: headReads === 1 ? "0" : "1" }] as T[];
      }
      return [{ sequence: "1", hash }] as T[];
    },
  };
  const primary = {
    query: async <T>() => {
      primaryReads++;
      return [{ observation }] as T[];
    },
  };
  const sample = await sampleDeletionRecovery(primary, journal, ID, "0", 300);
  assert.equal(primaryReads, 2);
  assert.equal(sample.report.healthy, true);
  await assert.rejects(sampleDeletionRecovery(primary, journal, ID, "2", 300), /regressed/);
});

test("least-privilege monitor and exact prepared-claim reconciliation preserve independent owners", async () => {
  const primary = new PGlite();
  const journal = new PGlite();
  try {
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
      await primary.exec(await readFile(new URL(file, dir), "utf8"));
    await journal.exec(
      await readFile(new URL("../../../ops/deletion-ledger.sql", import.meta.url), "utf8"),
    );
    const primarySql = sql(primary);
    const journalSql = sql(journal);
    const [state] = await journalSql.query<{ ledger_id: string }>(
      "select ledger_id::text from aperture_deletion_journal.state",
    );
    const id = state!.ledger_id;
    await primary.query(
      "insert into account_deletion_journal_binding(ledger_id,high_water) values ($1,0)",
      [id],
    );
    for (const owner of ["fresh", "pending-append", "pending-purge", "survivor"]) {
      await primary.query(
        'insert into "user" ("id","name","email","emailVerified") values ($1,$1,$2,true)',
        [owner, owner + "@example.test"],
      );
      await primary.query("insert into user_projects(id,user_id,name) values ($1,$2,'fixture')", [
        "project-" + owner,
        owner,
      ]);
      await primary.query(
        "insert into user_jobs(id,user_id,project_id,kind,instruction,status) values ($1,$2,$3,'composer','fixture','running')",
        ["job-" + owner, owner, "project-" + owner],
      );
    }
    for (const owner of ["fresh", "pending-append", "pending-purge"])
      await primary.query("select aperture_claim_billing_operation($1,$2,'delete')", [
        owner,
        "claim-" + owner,
      ]);
    await primary.query(
      "update user_settings set billing_operation_started_at=now()-interval '2 days' where user_id in ('pending-append','pending-purge')",
    );
    await primary.query(
      "select * from aperture_prepare_claimed_account_deletion('pending-append','claim-pending-append')",
    );
    await primary.query(
      "select * from aperture_prepare_claimed_account_deletion('pending-purge','claim-pending-purge')",
    );
    const writer = remoteDeletionJournal(journalSql, id, 0n);
    await writer.append(ownerDigest("pending-purge"));
    // The monitor role gets digest-only functions, not general primary table SELECT.
    await primary.exec(
      "create role fixture_monitor nologin; grant usage on schema public to fixture_monitor",
    );
    await primary.exec("set role fixture_monitor");
    await assert.rejects(readPrimaryRecoveryObservation(primarySql), /permission denied/);
    await primary.exec(
      "reset role; grant execute on function aperture_deletion_recovery_binding(),aperture_deletion_recovery_inventory() to fixture_monitor; set role fixture_monitor",
    );
    const sample = () => sampleDeletionRecovery(primarySql, journalSql, id, "1", 300);
    const monitor = await sample();
    assert.equal(monitor.report.integrityBlocked, false);
    assert.equal(monitor.report.healthy, false);
    assert.equal(monitor.report.counts.awaitingBillingAuthorization, 1);
    assert.equal(monitor.report.counts.awaitingIndependentAppend, 1);
    assert.equal(monitor.report.counts.awaitingPrimaryPurge, 1);
    assert.equal(monitor.report.counts.overdueClaims, 2);
    await assert.rejects(primary.query('select "id" from "user"'), /permission denied/);
    await assert.rejects(
      planPreparedDeletion(primarySql, monitor, {
        ownerId: "pending-append",
        operationId: "claim-pending-append",
      }),
      /permission denied/,
    );
    await primary.exec(
      "reset role; grant execute on function aperture_deletion_recovery_claim(text,text) to fixture_monitor; set role fixture_monitor",
    );
    const target = { ownerId: "pending-append", operationId: "claim-pending-append" };
    assert.equal(await planPreparedDeletion(primarySql, monitor, target), "eligible");
    assert.equal(
      await planPreparedDeletion(primarySql, monitor, {
        ownerId: "fresh",
        operationId: "claim-fresh",
      }),
      "blocked-not-prepared",
    );
    assert.equal(
      await planPreparedDeletion(primarySql, monitor, { ...target, operationId: "wrong" }),
      "blocked-exact-claim",
    );
    await primary.exec("reset role");
    await assert.rejects(
      completePreparedDeletion(primarySql, writer, monitor, target, {
        settled: false,
        operationId: target.operationId,
      }),
      /confirmation required/,
    );
    assert.equal(await writer.probe(), 1n);
    // A journal failure never purges or retries the payment.
    await assert.rejects(
      completePreparedDeletion(
        primarySql,
        {
          append: async () => {
            throw new Error("offline");
          },
        },
        monitor,
        target,
        { settled: true, operationId: target.operationId },
      ),
      /offline/,
    );
    assert.equal(
      (await primary.query('select "id" from "user" where "id"=\'pending-append\'')).rows.length,
      1,
    );
    assert.equal(
      await completePreparedDeletion(primarySql, writer, monitor, target, {
        settled: true,
        operationId: target.operationId,
      }),
      "completed",
    );
    let later = await sample();
    assert.equal(await planPreparedDeletion(primarySql, later, target), "already-completed");
    assert.equal(
      await completePreparedDeletion(primarySql, writer, later, target, {
        settled: true,
        operationId: target.operationId,
      }),
      "already-completed",
    );
    assert.equal(await writer.probe(), 2n);
    const pending = { ownerId: "pending-purge", operationId: "claim-pending-purge" };
    assert.equal(
      await completePreparedDeletion(primarySql, writer, later, pending, {
        settled: true,
        operationId: pending.operationId,
      }),
      "completed",
    );
    later = await sample();
    assert.equal(later.report.integrityBlocked, false);
    assert.equal(later.report.healthy, true);
    assert.equal(later.report.counts.awaitingBillingAuthorization, 1);
    assert.equal(await writer.probe(), 2n);
    assert.equal(
      (
        await primary.query<{ status: string }>(
          "select status from user_jobs where id='job-survivor'",
        )
      ).rows[0]?.status,
      "running",
    );
    // Journal authorization newer than restored primary fence is NOT a
    // prepared local repair; it requires an isolated recovery procedure.
    await writer.append(ownerDigest("outside-snapshot"));
    later = await sample();
    assert.equal(later.report.integrityBlocked, true);
    assert.equal(later.report.counts.journalMissingPrimaryFence, 1);
    assert.equal(
      await planPreparedDeletion(primarySql, later, {
        ownerId: "fresh",
        operationId: "claim-fresh",
      }),
      "blocked-integrity",
    );
  } finally {
    await Promise.all([primary.close(), journal.close()]);
  }
});
