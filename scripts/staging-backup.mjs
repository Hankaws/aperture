/**
 * Backs up the staging database and proves that the backup restores: see
 * docs/staging.md. Only reads the staging database. The copy goes into an empty
 * PostgreSQL database on this machine, which nothing else uses.
 *
 *   APERTURE_STAGING_RESTORE_DATABASE_URL  that empty database, on loopback
 *   APERTURE_STAGING_PG_MAJOR  16 (default) or 18, matching both databases and tools.
 *   APERTURE_STAGING_PG_IMAGE  a Docker image to take pg_dump and pg_restore from.
 *     Newer tools than the server write settings it does not know, and GitHub's
 *     machines come with newer ones. Without it, the ones on the PATH are used.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";
import {
  requireStagingMark,
  restoreConfiguration,
  stagingConfiguration,
} from "./staging-target.mjs";
import { postgresMajor, requireServerMajor, requireToolMajor } from "./postgres-major.mjs";

const config = stagingConfiguration(process.env);
const target = restoreConfiguration(process.env);
const image = process.env.APERTURE_STAGING_PG_IMAGE;
const major = postgresMajor(process.env.APERTURE_STAGING_PG_MAJOR || undefined);
const args = process.argv.slice(2);
const preflight = args.length === 1 && args[0] === "--check-versions";
assert(args.length === 0 || preflight, "Use staging-backup.mjs [--check-versions]");
const AUTHORITIES = "/etc/ssl/certs/ca-certificates.crt";

/** Credentials go in the environment: arguments are visible to other processes. */
async function tool(name, args, address) {
  const url = new URL(address);
  const env = {
    PGHOST: url.hostname.replace(/^\[|\]$/g, ""),
    PGPORT: url.port || "5432",
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: url.pathname.slice(1),
    PGCONNECT_TIMEOUT: "15",
    ...(url.searchParams.get("sslmode") === "verify-full"
      ? { PGSSLMODE: "verify-full", PGSSLROOTCERT: image ? AUTHORITIES : "system" }
      : {}),
  };
  const command = image
    ? [
        "docker",
        "run",
        "--rm",
        "--network=host",
        `--volume=${folder}:${folder}`,
        `--volume=${AUTHORITIES}:${AUTHORITIES}:ro`,
        ...Object.keys(env).map((key) => `--env=${key}`),
        image,
        name,
        ...args,
      ]
    : [name, ...args];
  const child = spawn(command[0], command.slice(1), {
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 10 * 60_000,
    env: { PATH: process.env.PATH, HOME: process.env.HOME, ...env },
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output = (output + chunk).slice(-2000)));
  let problems = "";
  child.stderr.on("data", (chunk) => (problems = (problems + chunk).slice(-2000)));
  const [code] = await once(child, "close");
  if (code !== 0) throw new Error(`${name} failed (${code ?? "timed out"}): ${problems.trim()}`);
  return output;
}

const connect = async (connectionString) => {
  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 15_000,
    statement_timeout: 120_000,
  });
  client.on("error", () => {});
  await client.connect();
  // Rows are compared as text, which these settings change.
  await client.query("set timezone to 'UTC'; set datestyle to 'ISO'; set extra_float_digits to 1");
  return client;
};

/** Every table's rows, and the functions, triggers, constraints and indexes around them. */
async function contents(client) {
  const rows = async (text) => (await client.query(text)).rows;
  const found = {};
  for (const { name } of await rows(
    `select c.relname as name from pg_class c
     where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') order by 1`,
  )) {
    const [{ n, digest }] = await rows(
      `select count(*)::int as n, md5(string_agg(h, '' order by h)) as digest
       from (select md5(t::text) as h from public.${pg.escapeIdentifier(name)} t) rows`,
    );
    found[`table ${name}`] = `${n} rows ${digest}`;
  }
  for (const [kind, text] of Object.entries({
    functions: `select pg_get_functiondef(oid) as line from pg_proc
      where pronamespace = 'public'::regnamespace and prokind in ('f', 'p')`,
    triggers: `select pg_get_triggerdef(t.oid) || t.tgenabled::text as line from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      where c.relnamespace = 'public'::regnamespace and not t.tgisinternal`,
    constraints: `select conrelid::regclass::text || conname || pg_get_constraintdef(oid) as line
      from pg_constraint where connamespace = 'public'::regnamespace`,
    indexes: "select indexdef as line from pg_indexes where schemaname = 'public'",
    sequences: `select sequencename || coalesce(last_value::text, '-') as line
      from pg_sequences where schemaname = 'public'`,
  })) {
    const lines = (await rows(text)).map(({ line }) => line).sort();
    found[kind] =
      `${lines.length} ${createHash("sha256").update(JSON.stringify(lines)).digest("hex")}`;
  }
  return found;
}

const folder = await mkdtemp(join(tmpdir(), "aperture-staging-backup-"));
const archive = join(folder, "staging.dump");
const clients = [];
try {
  const source = await connect(config.database);
  clients.push(source);
  const copy = await connect(target);
  clients.push(copy);
  await requireServerMajor(source, major, "Source");
  await requireServerMajor(copy, major, "Restore target");
  for (const name of ["pg_dump", "pg_restore"])
    requireToolMajor(await tool(name, ["--version"], target), major, name);
  console.log(`PostgreSQL ${major}: source, restore target and backup tools match.`);
  const [{ used }] = (
    await copy.query(
      `select exists (select 1 from pg_class where relnamespace = 'public'::regnamespace) as used`,
    )
  ).rows;
  assert(!used, "The database to restore into is not empty");

  if (!preflight) {
    // The backup and the comparison see the same moment, whatever the site does meanwhile.
    await source.query("begin transaction isolation level repeatable read read only");
    await requireStagingMark(source, config.id);
    const [{ snapshot }] = (await source.query("select pg_export_snapshot() as snapshot")).rows;
    const before = await contents(source);
    assert(
      Object.keys(before).length > 20,
      "The staging database has too few tables to be the app's",
    );

    let start = Date.now();
    await tool(
      "pg_dump",
      [
        "--format=custom",
        "--no-owner",
        "--no-privileges",
        `--snapshot=${snapshot}`,
        `--file=${archive}`,
      ],
      config.database,
    );
    const backupSeconds = (Date.now() - start) / 1000;
    await source.query("rollback");

    start = Date.now();
    await tool(
      "pg_restore",
      [
        "--no-owner",
        "--no-privileges",
        "--single-transaction",
        "--exit-on-error",
        `--dbname=${new URL(target).pathname.slice(1)}`,
        archive,
      ],
      target,
    );
    const restoreSeconds = (Date.now() - start) / 1000;

    const after = await contents(copy);
    const different = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (name) => before[name] !== after[name],
    );
    assert.deepEqual(different, [], "The restored copy differs from staging");
    const { size } = await stat(archive);
    console.log(
      `Backed up ${Math.ceil(size / 1024)} KB in ${backupSeconds.toFixed(1)}s and restored it in ${restoreSeconds.toFixed(1)}s.`,
    );
    console.log(
      `${Object.keys(before).filter((name) => name.startsWith("table ")).length} tables, their rows, functions, triggers, constraints and indexes match.`,
    );
    console.log("Staging backup and restore passed.");
  }
} finally {
  await Promise.all(clients.map((client) => client.end().catch(() => {})));
  await rm(folder, { recursive: true, force: true });
}
