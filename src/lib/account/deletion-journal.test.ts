import assert from "node:assert/strict";
import test from "node:test";
import { readdir, readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { withBillingOperation } from "../billing/operation-lock.ts";
import { openDeletionJournal } from "./deletion-journal.server.ts";
import {
  journaledAccountDeletion,
  ownerDigest,
  readDeletionJournalSnapshot,
  remoteDeletionJournal,
  writerConfiguration,
  type JournalQuery,
} from "./deletion-journal.ts";

const PRIMARY = "postgresql://primary:password@primary.example:5432/primary";
const JOURNAL = "postgresql://writer:password@journal.example:5432/journal?sslmode=verify-full";
const ID = "4e6904d0-3518-4b6b-9177-309f561cfad1";
const sql = (db: PGlite): JournalQuery => ({
  query: async <T>(text: string, params?: unknown[]) => (await db.query<T>(text, params)).rows,
});

test("preview never contacts a journal and real primary requires a separate TLS-verified binding", () => {
  assert.equal(writerConfiguration({}), null);
  assert.throws(() => writerConfiguration({ DATABASE_URL: PRIMARY }));
  assert.throws(() => writerConfiguration({ APERTURE_DELETION_LEDGER_DATABASE_URL: JOURNAL }));
  const config = {
    DATABASE_URL: PRIMARY,
    APERTURE_DELETION_LEDGER_DATABASE_URL: JOURNAL,
    APERTURE_DELETION_LEDGER_ID: ID,
  };
  assert.equal(writerConfiguration(config)?.ledgerId, ID);
  for (const bad of [
    JOURNAL.replace("journal.example", "primary.example"),
    JOURNAL.replace("journal.example", "PRIMARY.example."),
    JOURNAL.replace("verify-full", "disable"),
    JOURNAL + "&host=primary.example",
    "https://journal.example/ledger",
  ])
    assert.throws(() =>
      writerConfiguration({ ...config, APERTURE_DELETION_LEDGER_DATABASE_URL: bad }),
    );
  assert.throws(() => writerConfiguration({ ...config, APERTURE_DELETION_LEDGER_ID: "wrong" }));
});

test("only Grok's hosting deletes without a journal, and never from a database that had one", async () => {
  const grok = { DATABASE_URL: PRIMARY, GROK_PROJECT_ID: "project" };
  assert.equal(writerConfiguration(grok), null);
  for (const half of [
    { APERTURE_DELETION_LEDGER_DATABASE_URL: JOURNAL },
    { APERTURE_DELETION_LEDGER_ID: ID },
  ])
    assert.throws(() => writerConfiguration({ ...grok, ...half }));

  const db = new PGlite();
  const before = { ...process.env };
  try {
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
      await db.exec(await readFile(new URL(file, dir), "utf8"));
    for (const owner of ["a", "b"]) {
      await db.exec(
        `insert into "user" ("id","name","email","emailVerified") values ('${owner}','A','${owner}@example.test',true);
         insert into user_projects(id,user_id,name) values ('project-${owner}','${owner}','Fixture')`,
      );
    }
    const primary = sql(db);
    const people = async () =>
      (await primary.query<{ id: string }>('select "id" from "user" order by 1')).map((r) => r.id);
    const remove = async (owner: string) => {
      const journal = await openDeletionJournal(primary);
      await withBillingOperation(primary, owner, "delete", (operation) =>
        journaledAccountDeletion(primary, journal, owner, operation, async () => {}),
      );
    };
    Object.assign(process.env, grok);
    delete process.env.APERTURE_DELETION_LEDGER_DATABASE_URL;
    delete process.env.APERTURE_DELETION_LEDGER_ID;

    await remove("a");
    assert.deepEqual(await people(), ["b"]);
    const [fence] = await primary.query<{ deleted: boolean }>(
      "select aperture_account_deleted('a') as deleted",
    );
    assert.equal(fence?.deleted, true);

    await db.exec(
      `insert into account_deletion_journal_binding(ledger_id,high_water) values ('${ID}',0)`,
    );
    await assert.rejects(remove("b"), /bound to a deletion journal/);
    assert.deepEqual(await people(), ["b"]);
    delete process.env.GROK_PROJECT_ID;
    await assert.rejects(remove("b"), /not configured/);
  } finally {
    process.env = before;
    await db.close();
  }
});

test("an independent durable authorization survives append response loss and primary purge failure", async () => {
  const primary = new PGlite();
  const independent = new PGlite();
  try {
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
      await primary.exec(await readFile(new URL(file, dir), "utf8"));
    await independent.exec(
      await readFile(new URL("../../../ops/deletion-ledger.sql", import.meta.url), "utf8"),
    );
    await independent.exec(
      "create role fixture_writer nologin; grant usage on schema aperture_deletion_journal to fixture_writer; grant execute on function aperture_deletion_journal.probe(uuid),aperture_deletion_journal.append_authorization(uuid,bytea) to fixture_writer",
    );
    const [state] = await sql(independent).query<{ ledger_id: string }>(
      "select ledger_id::text from aperture_deletion_journal.state",
    );
    const ledgerId = state!.ledger_id;
    const primarySql = sql(primary);
    const ledgerSql = sql(independent);
    await primary.query<Record<string, unknown>>(
      "insert into account_deletion_journal_binding(ledger_id,high_water) values ($1,0)",
      [ledgerId],
    );
    for (const owner of ["a", "b", "c", "d"]) {
      await primary.query<Record<string, unknown>>(
        'insert into "user" ("id","name","email","emailVerified") values ($1,$1,$2,true)',
        [owner, owner + "@example.test"],
      );
      await primary.query<Record<string, unknown>>(
        "insert into user_projects(id,user_id,name) values ($1,$2,'Fixture')",
        ["project-" + owner, owner],
      );
      await primary.query<Record<string, unknown>>(
        "insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run) values ($1,$2,$3,'Fixture',15,now())",
        ["schedule-" + owner, owner, "project-" + owner],
      );
      await primary.query<Record<string, unknown>>(
        "insert into user_jobs(id,user_id,project_id,kind,instruction,status) values ($1,$2,$3,'composer','Fixture','running')",
        ["job-" + owner, owner, "project-" + owner],
      );
    }
    const writer = remoteDeletionJournal(ledgerSql, ledgerId, 0n);
    // Verify role permissions: writer can call fixed functions but not access
    // or alter journal storage. No arbitrary data is accepted by the append.
    await independent.exec("set role fixture_writer");
    assert.equal(await writer.probe(), 0n);
    await assert.rejects(
      independent.query("select * from aperture_deletion_journal.authorizations"),
      /permission denied/,
    );
    await assert.rejects(
      independent.query("delete from aperture_deletion_journal.authorizations"),
      /permission denied/,
    );
    await assert.rejects(
      independent.query(
        "select aperture_deletion_journal.append_authorization($1::uuid,decode('ff','hex'))",
        [ledgerId],
      ),
      /Invalid deletion digest/,
    );
    await assert.rejects(remoteDeletionJournal(ledgerSql, ID, 0n).probe(), /identity mismatch/);
    let firstClaim = "";
    await assert.rejects(
      withBillingOperation(primarySql, "a", "delete", async (operation) => {
        firstClaim = operation.id;
        await journaledAccountDeletion(
          primarySql,
          {
            append: async (hash) => {
              await writer.append(hash);
              throw new Error("lost acknowledgment");
            },
          },
          "a",
          operation,
          async (ids) => {
            assert.deepEqual(ids, ["job-a"]);
          },
        );
      }),
      /lost acknowledgment/,
    );
    // The acknowledgment was lost after the independent append. Primary
    // retains data/claim but refuses session/writes; stopped jobs cannot resume.
    assert.equal(
      (
        await primary.query<Record<string, unknown>>(
          "select aperture_account_deleted('a') as deleted",
        )
      ).rows[0]?.deleted,
      true,
    );
    assert.equal(
      (await primary.query<Record<string, unknown>>('select "id" from "user" where "id"=\'a\''))
        .rows.length,
      1,
    );
    assert.equal(
      (
        await primary.query<Record<string, unknown>>(
          "select status from user_jobs where id='job-a'",
        )
      ).rows[0]?.status,
      "stopped",
    );
    assert.equal(
      (
        await primary.query<Record<string, unknown>>(
          "select enabled from project_schedules where id='schedule-a'",
        )
      ).rows[0]?.enabled,
      false,
    );
    assert.equal(
      (
        await primary.query<Record<string, unknown>>(
          "select billing_operation_id from user_settings where user_id='a'",
        )
      ).rows[0]?.billing_operation_id,
      firstClaim,
    );
    await assert.rejects(
      primary.query<Record<string, unknown>>(
        "update user_projects set name='late' where user_id='a'",
      ),
      /Account has been deleted/,
    );
    const receipt = await writer.append(ownerDigest("a"));
    assert.equal(receipt.sequence, "1");
    assert.equal(receipt.head, "1");
    await assert.rejects(
      primary.query<Record<string, unknown>>(
        "select * from aperture_complete_journaled_account_deletion('a',$1,'local-preview',0,0)",
        [firstClaim],
      ),
      /Invalid local deletion receipt/,
    );
    await assert.rejects(
      primary.query<Record<string, unknown>>(
        "select * from aperture_complete_journaled_account_deletion('a','wrong',$1,1,1)",
        [ledgerId],
      ),
      /claim has changed/,
    );
    await primary.query<Record<string, unknown>>(
      "select * from aperture_complete_journaled_account_deletion('a',$1,$2,$3::bigint,$4::bigint)",
      [firstClaim, ledgerId, receipt.sequence, receipt.head],
    );
    assert.equal(
      (await primary.query<Record<string, unknown>>('select "id" from "user" where "id"=\'a\''))
        .rows.length,
      0,
    );
    assert.equal(
      (
        await primary.query<Record<string, unknown>>(
          "select high_water::text from account_deletion_journal_binding",
        )
      ).rows[0]?.high_water,
      "1",
    );

    // Failure BEFORE independent commit: account fenced and claim held but
    // no primary purge; operator reconciles, not an automatic billing retry.
    let secondClaim = "";
    await assert.rejects(
      withBillingOperation(primarySql, "b", "delete", async (operation) => {
        secondClaim = operation.id;
        await journaledAccountDeletion(
          primarySql,
          {
            append: async () => {
              throw new Error("offline");
            },
          },
          "b",
          operation,
          async () => {},
        );
      }),
      /offline/,
    );
    assert.equal(await writer.probe(), 1n);
    assert.equal(
      (await primary.query<Record<string, unknown>>('select "id" from "user" where "id"=\'b\''))
        .rows.length,
      1,
    );
    const bReceipt = await writer.append(ownerDigest("b"));
    // Fail the purge transaction after the external record exists.
    await primary.exec(
      "create function block_fixture_purge() returns trigger language plpgsql as $$ begin if old.user_id='b' then raise exception 'fixture purge rollback'; end if; return old; end; $$; create trigger fixture_purge_failure before delete on user_settings for each row execute function block_fixture_purge()",
    );
    await assert.rejects(
      primary.query<Record<string, unknown>>(
        "select * from aperture_complete_journaled_account_deletion('b',$1,$2,2,2)",
        [secondClaim, ledgerId],
      ),
      /fixture purge rollback/,
    );
    assert.equal(await writer.probe(), 2n);
    assert.equal(
      (
        await primary.query<Record<string, unknown>>(
          "select high_water::text from account_deletion_journal_binding",
        )
      ).rows[0]?.high_water,
      "1",
    );
    assert.equal(
      (
        await primary.query<Record<string, unknown>>(
          "select billing_operation_id from user_settings where user_id='b'",
        )
      ).rows[0]?.billing_operation_id,
      secondClaim,
    );
    await primary.exec("drop trigger fixture_purge_failure on user_settings");
    assert.deepEqual(await writer.append(ownerDigest("b")), bReceipt);
    await primary.query<Record<string, unknown>>(
      "select * from aperture_complete_journaled_account_deletion('b',$1,$2,2,2)",
      [secondClaim, ledgerId],
    );

    await withBillingOperation(primarySql, "c", "delete", async (operation) => {
      await journaledAccountDeletion(primarySql, writer, "c", operation, async () => {});
    });
    assert.equal(
      (await primary.query<Record<string, unknown>>('select "id" from "user" order by "id"'))
        .rows[0]?.id,
      "d",
    );
    assert.equal(
      (
        await primary.query<Record<string, unknown>>(
          "select status from user_jobs where id='job-d'",
        )
      ).rows[0]?.status,
      "running",
    );
    assert.equal(await writer.probe(), 3n);
    await independent.exec("reset role");
    const snapshot = await readDeletionJournalSnapshot(ledgerSql, ledgerId, "3");
    assert.deepEqual(snapshot.hashes, ["a", "b", "c"].map(ownerDigest));
    await assert.rejects(readDeletionJournalSnapshot(ledgerSql, ledgerId, "4"), /regressed/);
    await independent.query(
      "delete from aperture_deletion_journal.authorizations where sequence=2",
    );
    await assert.rejects(
      readDeletionJournalSnapshot(ledgerSql, ledgerId, "3"),
      /incomplete|missing/,
    );
  } finally {
    await Promise.all([primary.close(), independent.close()]);
  }
});

test("journal diagnostics expose only fixed stages and known reasons", async (t) => {
  const log = t.mock.method(console, "error", () => {});
  const before = { ...process.env };
  try {
    Object.assign(process.env, {
      DATABASE_URL: PRIMARY,
      APERTURE_DELETION_LEDGER_DATABASE_URL: JOURNAL,
      APERTURE_DELETION_LEDGER_ID: ID,
    });
    for (const code of ["42501", "private-detail"]) {
      const primary: JournalQuery = {
        async query() {
          throw Object.assign(new Error(JOURNAL), { code });
        },
      };
      await assert.rejects(openDeletionJournal(primary));
    }
    process.env.APERTURE_DELETION_LEDGER_ID = "private-detail";
    await assert.rejects(openDeletionJournal({ query: async () => [] }));
    assert.deepEqual(
      log.mock.calls.map((call) => call.arguments),
      [
        ["[account] deletion journal failed at primary binding (permission denied)"],
        ["[account] deletion journal failed at primary binding (unavailable)"],
        ["[account] deletion journal failed at configuration (unavailable)"],
      ],
    );
  } finally {
    process.env = before;
  }
});
