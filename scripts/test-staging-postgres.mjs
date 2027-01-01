/**
 * Rehearses the staging tools as an operator runs them, on loopback: the built
 * app on real PostgreSQL databases, once without a deletion journal, once as on
 * Grok's hosting, which can have none, and once with one bound over verified TLS.
 * Build first. The server needs ssl on, with a certificate for "localhost" whose
 * authority is in APERTURE_STAGING_TEST_CA.
 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  admin,
  cleanUp,
  database,
  query,
  ROOT,
  run,
  SCHEDULE_SECRET,
  serve,
  tag,
} from "./rehearsal.mjs";

const CA = process.env.APERTURE_STAGING_TEST_CA;

async function site(port, url, journal) {
  const { at, log } = await serve(port, url, journal);
  const id = randomUUID();
  return (script, extra = {}, args = []) =>
    run("node", [`scripts/${script}.mjs`, ...args], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ...(process.env.PW_CHROMIUM ? { PW_CHROMIUM: process.env.PW_CHROMIUM } : {}),
        ...(process.env.APERTURE_STAGING_PG_IMAGE
          ? { APERTURE_STAGING_PG_IMAGE: process.env.APERTURE_STAGING_PG_IMAGE }
          : {}),
        APERTURE_STAGING_PG_MAJOR: process.env.APERTURE_STAGING_PG_MAJOR || "16",
        APERTURE_STAGING_URL: at,
        APERTURE_STAGING_DATABASE_URL: url.href,
        APERTURE_STAGING_ID: id,
        ...extra,
      },
    }).then(
      ({ stdout }) => ({ ok: true, out: stdout }),
      (error) => ({ ok: false, out: `${error.stdout}${error.stderr}\n${log()}` }),
    );
}

const passes = (result, ...lines) => {
  assert(result.ok, result.out);
  for (const line of lines) assert.match(result.out, line);
};

try {
  assert(CA, "Set APERTURE_STAGING_TEST_CA to the certificate authority's file");
  const [open, grok, bound, journalDb] = [
    await database("open"),
    await database("grok"),
    await database("bound"),
    await database("journal"),
  ];

  // A separate database, reached under another name over TLS by a role that can
  // only append. It shares this server, which a real one must never do.
  const ledger = await readFile(new URL("../ops/deletion-ledger.sql", import.meta.url), "utf8");
  await query(journalDb, ledger);
  const [{ ledger_id: ledgerId }] = (
    await query(journalDb, "select ledger_id::text from aperture_deletion_journal.state")
  ).rows;
  const writer = `journal_writer_${tag}`;
  const password = randomBytes(24).toString("hex");
  await query(
    journalDb,
    `create role ${writer} login password '${password}';
     grant usage on schema aperture_deletion_journal to ${writer};
     grant execute on function aperture_deletion_journal.probe(uuid),
       aperture_deletion_journal.append_authorization(uuid,bytea) to ${writer};`,
  );
  const writerUrl = new URL(journalDb);
  writerUrl.hostname = "localhost";
  writerUrl.username = writer;
  writerUrl.password = password;
  writerUrl.searchParams.set("sslmode", "verify-full");

  const [unbound, onGrok, journaled] = await Promise.all([
    site(8161, open),
    // Grok's hosting: it names its project, and has no journal.
    site(8163, grok, {
      GROK_PROJECT_ID: "rehearsal",
      APERTURE_DEPLOYMENT_MODE: "self-hosted",
    }),
    site(8162, bound, {
      APERTURE_DELETION_LEDGER_DATABASE_URL: writerUrl.href,
      APERTURE_DELETION_LEDGER_ID: ledgerId,
      NODE_EXTRA_CA_CERTS: CA,
    }),
  ]);
  await query(
    bound,
    `insert into account_deletion_journal_binding(ledger_id,high_water) values ('${ledgerId}',0)`,
  );

  const [refused, unjournaled, deleted] = await Promise.all([
    unbound("staging-acceptance"),
    onGrok("staging-acceptance", { APERTURE_STAGING_NO_JOURNAL: "true" }),
    journaled("staging-acceptance", { APERTURE_STAGING_SCHEDULE_SECRET: SCHEDULE_SECRET }),
  ]);
  passes(
    refused,
    /refused deletion and kept whole/,
    /NOT TESTED: account deletion/,
    /NOT TESTED: schedules/,
    /passed\./,
  );
  console.log("Without a journal, the app refused to delete the account and the run said so.");
  passes(unjournaled, /left no rows and stays deleted/, /passed\./);
  console.log("On Grok's hosting, which can have none, the account was deleted.");
  passes(deleted, /left no rows, and the independent journal recorded it/, /passed\./);
  assert(!/NOT TESTED/.test(deleted.out), deleted.out);
  console.log("Schedules, jobs, teams and memory passed, and that deletion removed them too.");
  const { rows } = await query(
    journalDb,
    "select count(*)::int n from aperture_deletion_journal.authorizations",
  );
  assert.deepEqual(rows, [{ n: 1 }]);
  console.log("With one, a signed-in deletion was journaled over TLS and left nothing behind.");

  // Unmarked, then into a database in use, then for real.
  const [unmarked, used, empty] = [
    await database("unmarked"),
    await database("used"),
    await database("restored"),
  ];
  await query(unmarked, 'create table "user"("id" text)');
  await query(used, "create table keep(value int)");
  const restoreTo = (url) => ({ APERTURE_STAGING_RESTORE_DATABASE_URL: url.href });
  for (const [result, reason] of [
    [
      await journaled("staging-backup", {
        ...restoreTo(empty),
        APERTURE_STAGING_DATABASE_URL: unmarked.href,
      }),
      /no matching staging mark/,
    ],
    [await journaled("staging-backup", restoreTo(used)), /not empty/],
  ]) {
    assert(!result.ok, "The backup tool accepted a database it must refuse");
    assert.match(result.out, reason);
  }
  const args = restoreTo(empty);
  const wrongMajor = process.env.APERTURE_STAGING_PG_MAJOR === "18" ? "16" : "18";
  const mismatch = await journaled("staging-backup", {
    ...args,
    APERTURE_STAGING_PG_MAJOR: wrongMajor,
  });
  assert(!mismatch.ok, "A backup with the wrong PostgreSQL major was accepted");
  assert.match(mismatch.out, /Source PostgreSQL major must be/);
  assert.deepEqual(
    (
      await query(
        empty,
        "select count(*)::int n from pg_class where relnamespace = 'public'::regnamespace",
      )
    ).rows,
    [{ n: 0 }],
  );
  passes(
    await journaled("staging-backup", args, ["--check-versions"]),
    /source, restore target and backup tools match/,
  );
  assert.deepEqual(
    (
      await query(
        empty,
        "select count(*)::int n from pg_class where relnamespace = 'public'::regnamespace",
      )
    ).rows,
    [{ n: 0 }],
  );
  const backup = await journaled("staging-backup", args);
  passes(backup, /tables, their rows, .* match\./, /Staging backup and restore passed\./);
  console.log(backup.out.trim());

  const load = await unbound("staging-load", {
    APERTURE_STAGING_STEPS: "5,15",
    APERTURE_STAGING_SECONDS: "5",
  });
  passes(load, /5 people: \d+ ok, 0 failed/, /15 people: \d+ ok, 0 failed/, /passed\./);
  console.log(load.out.trim());

  // A database with one real person in it is left exactly as it was.
  await query(
    open,
    `insert into "user"("id","name","email","emailVerified") values ('someone','Someone','someone@example.test',true)`,
  );
  const count = async () => (await query(open, 'select count(*)::int n from "user"')).rows[0].n;
  const people = await count();
  for (const script of ["staging-acceptance", "staging-load"]) {
    const result = await unbound(script);
    assert(!result.ok, "A database with a real account was accepted");
    assert.match(result.out, /accounts the staging tools did not make/);
  }
  assert.equal(await count(), people);
  console.log("Both tools refused a database holding somebody else's account.");
} finally {
  await cleanUp();
  await admin.query(`drop role if exists journal_writer_${tag}`);
  await admin.end();
}
