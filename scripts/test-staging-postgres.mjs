/**
 * Rehearses the staging tools as an operator runs them, on loopback: the built
 * app on real PostgreSQL databases, once without a deletion journal and once with
 * one bound over verified TLS. Build first. The server needs ssl on, with a
 * certificate for "localhost" whose authority is in APERTURE_STAGING_TEST_CA.
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import pg from "pg";
import { previewAnnounced, stop, waitFor } from "./smoke-projects.mjs";
import { stagingUrl } from "./staging-db.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CA = process.env.APERTURE_STAGING_TEST_CA;
const run = promisify(execFile);
const base = stagingUrl();
const tag = randomBytes(4).toString("hex");
const SCHEDULE_SECRET = randomBytes(24).toString("hex");
const made = [];
const servers = [];

const admin = new pg.Client({ connectionString: base.href });
await admin.connect();

async function database(name) {
  const url = new URL(base);
  url.hostname = "127.0.0.1";
  url.pathname = `/aperture_${name}_${tag}`;
  await admin.query(`create database ${url.pathname.slice(1)}`);
  made.push(url.pathname.slice(1));
  return url;
}

async function query(url, text) {
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    return await client.query(text);
  } finally {
    await client.end();
  }
}

async function site(port, url, journal = {}) {
  const at = `http://127.0.0.1:${port}`;
  await run("node", ["--experimental-strip-types", "scripts/migrate.mjs"], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, DATABASE_URL: url.href },
  });
  const child = spawn(
    "npm",
    ["run", "preview", "--", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    {
      cwd: ROOT,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CI: "true",
        DATABASE_URL: url.href,
        BETTER_AUTH_URL: at,
        BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
        APERTURE_SECRETS_KEY: randomBytes(32).toString("hex"),
        VITE_AUTH_ENABLED: "true",
        APERTURE_MODEL: "replay",
        APERTURE_SCHEDULE_SECRET: SCHEDULE_SECRET,
        ...journal,
      },
    },
  );
  servers.push(child);
  let log = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => (log = (log + chunk).slice(-4000)));
  await waitFor("The staging server did not start", async () => {
    assert(child.exitCode === null, log);
    assert(previewAnnounced(log, port));
  });
  const id = randomUUID();
  return (script, extra = {}) =>
    run("node", [`scripts/${script}.mjs`], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ...(process.env.PW_CHROMIUM ? { PW_CHROMIUM: process.env.PW_CHROMIUM } : {}),
        APERTURE_STAGING_URL: at,
        APERTURE_STAGING_DATABASE_URL: url.href,
        APERTURE_STAGING_ID: id,
        ...extra,
      },
    }).then(
      ({ stdout }) => ({ ok: true, out: stdout }),
      (error) => ({ ok: false, out: `${error.stdout}${error.stderr}\n${log}` }),
    );
}

const passes = (result, ...lines) => {
  assert(result.ok, result.out);
  for (const line of lines) assert.match(result.out, line);
};

try {
  assert(CA, "Set APERTURE_STAGING_TEST_CA to the certificate authority's file");
  const [open, bound, journalDb] = [
    await database("open"),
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

  const [unbound, journaled] = await Promise.all([
    site(8161, open),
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

  const [refused, deleted] = await Promise.all([
    unbound("staging-acceptance"),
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
  passes(deleted, /left no rows, and the independent journal recorded it/, /passed\./);
  assert(!/NOT TESTED/.test(deleted.out), deleted.out);
  console.log("Schedules, jobs, teams and memory passed, and that deletion removed them too.");
  const { rows } = await query(
    journalDb,
    "select count(*)::int n from aperture_deletion_journal.authorizations",
  );
  assert.deepEqual(rows, [{ n: 1 }]);
  console.log("With one, a signed-in deletion was journaled over TLS and left nothing behind.");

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
  await Promise.all(servers.map((server) => stop(server)));
  for (const name of made) await admin.query(`drop database ${name} with (force)`);
  await admin.query(`drop role if exists journal_writer_${tag}`);
  await admin.end();
}
