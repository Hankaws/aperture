/**
 * Phase 8.2: a recovery exercise on disposable databases in memory (PGLite), with measured RPO
 * and RTO. docs/phase-8-recovery-rpo-rto.md says what it shows and what it does not.
 *
 * 1. A made-up site with several people is filled, with sign-ins, saved keys and tokens that a
 *    copy must leave behind. One account was deleted before, and its fence stays.
 * 2. The site's own nightly copy is made, packed and locked (sentCopy), and kept as a file.
 * 3. After the copy, one person saves more work, and another deletes their account. The deletion
 *    is written to a separate disposable journal database.
 * 4. The site is lost. The copy is opened and checked, and put back into a fresh database, but
 *    only through the real restore route's gate: refused unless the site is closed for a restore.
 * 5. The deletions in the journal are replayed with the isolated restore replay library.
 * 6. The result is compared with what was there when the copy was made.
 *
 * Nothing here connects to a database outside this process, and no key or secret is real.
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { gunzipSync } from "node:zlib";
import { PGlite } from "@electric-sql/pglite";
import {
  ownerDigest,
  readDeletionJournalSnapshot,
  remoteDeletionJournal,
  type JournalQuery,
} from "../account/deletion-journal.ts";
import { inspectIsolatedRestore, replayIsolatedRestore } from "../account/isolated-recovery.ts";
import { openFiles } from "../security/at-rest.ts";
import { openSecret, sealSecret } from "../security/secret-box.ts";
import { secretKeys } from "../security/secrets.server.ts";
import { readCopy, type CopyEnd, type CopyHead, type CopyRow } from "./copy.ts";
import { emptyDatabase, MIGRATIONS, type EmptyDatabase } from "./empty-database.ts";
import { keyOf, newKey, unlock } from "./lock.ts";
import {
  judge,
  measuredRtoMs,
  NIGHTLY_CADENCE_MS,
  PROPOSED_TARGETS,
  recoveryPointAgeMs,
  type ObjectiveResult,
  type StepTimings,
  type Targets,
  worstCaseRpoMs,
} from "./recovery-objectives.ts";
import { RECEIPT_BYTES, sentCopy, type Receipt } from "./send.server.ts";
import { packStep, takeStep } from "./step.ts";
import { COPIED, NOT_COPIED, quoted, sealedColumns } from "./tables.ts";

type Site = EmptyDatabase & { secret: string };

const queryOf =
  (db: PGlite): JournalQuery["query"] =>
  async <T>(text: string, params?: unknown[]) =>
    (await db.query<T>(text, params)).rows;

/** Runs as the site that has this database: with its own key for what it seals. */
async function on<T>(at: Site, work: () => Promise<T>): Promise<T> {
  const before = process.env.BETTER_AUTH_SECRET;
  process.env.BETTER_AUTH_SECRET = at.secret;
  try {
    return await work();
  } finally {
    if (before === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = before;
  }
}

async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const result = await work();
  return [result, performance.now() - start];
}

// ---------------------------------------------------------------------------------------------
// The people on the made-up site

type Person = { id: string; name: string };

const PEOPLE: Person[] = [
  { id: "drill-ann", name: "Ann" },
  { id: "drill-ben", name: "Ben" },
  { id: "drill-chen", name: "Chen" },
  { id: "drill-dana", name: "Dana" },
];
/** Deleted before the copy: its fence is in the copy. */
const GONE_BEFORE = "drill-gone-before";
/** Deletes their account after the copy: only the journal knows. */
const GONE_AFTER = "drill-dana";

/** What must not be in a copy. Each is put into the source, and looked for afterwards. */
const leftOut = (person: Person) => ({
  session: `SESSION-TOKEN-left-out-${person.id}`,
  access: `ACCESS-TOKEN-left-out-${person.id}`,
  refresh: `REFRESH-TOKEN-left-out-${person.id}`,
  idToken: `ID-TOKEN-left-out-${person.id}`,
  grokKey: `xai-saved-key-left-out-${person.id}`,
  github: `gho-github-token-left-out-${person.id}`,
  mcp: `mcp-tool-key-left-out-${person.id}`,
  agent: `agent-token-left-out-${person.id}`,
  verification: `verification-left-out-${person.id}`,
  payload: `job-payload-left-out-${person.id}`,
});

const projectOf = (person: Person) => `project-${person.id}`;
const fileText = (person: Person) => `export const owner = "${person.name}";\n`;

async function seedPerson(at: Site, person: Person, n: number) {
  const q = at.query;
  const keys = secretKeys();
  const secret = leftOut(person);
  const project = projectOf(person);
  await q(`insert into "user" (id, name, email, "emailVerified") values ($1, $2, $3, true)`, [
    person.id,
    person.name,
    `${person.id}@example.test`,
  ]);
  await q(
    `insert into "account" (id, "accountId", "providerId", "userId", "accessToken", "refreshToken",
       "idToken", "updatedAt") values ($1, $2, 'grok', $2, $3, $4, $5, now())`,
    [`account-${person.id}`, person.id, secret.access, secret.refresh, secret.idToken],
  );
  await q(
    `insert into "session" (id, "expiresAt", token, "updatedAt", "userId")
       values ($1, now() + interval '7 days', $2, now(), $3)`,
    [`session-${person.id}`, secret.session, person.id],
  );
  await q(
    `insert into "verification" (id, identifier, value, "expiresAt")
       values ($1, $2, $3, now() + interval '1 hour')`,
    [`verification-${person.id}`, `${person.id}@example.test`, secret.verification],
  );
  await q(
    `insert into user_settings (user_id, plan, grok_key, github_token, github_login, mcp_json)
       values ($1, $2, $3, $4, $5, $6)`,
    [
      person.id,
      n % 2 === 0 ? "pro" : "hobby",
      sealSecret(secret.grokKey, keys),
      sealSecret(secret.github, keys),
      person.name.toLowerCase(),
      sealSecret(JSON.stringify({ tool: { key: secret.mcp } }), keys),
    ],
  );
  await q(
    `insert into agent_tokens (id, user_id, name, token_hash, hint) values ($1, $2, 'laptop', $3, 'apt_')`,
    [
      `agent-token-${person.id}`,
      person.id,
      createHash("sha256").update(secret.agent).digest("hex"),
    ],
  );
  await q(
    `insert into user_agents (id, user_id, name, kind, endpoint, token_enc)
       values ($1, $2, 'Helper', 'acp', 'https://agent.example.test', $3)`,
    [`agent-${person.id}`, person.id, sealSecret(secret.agent, keys)],
  );
  await q("insert into user_projects (id, user_id, name) values ($1, $2, $3)", [
    project,
    person.id,
    sealSecret(`${person.name}'s project`, keys, ""),
  ]);
  await q(
    "insert into project_workspaces (project_id, user_id, files) values ($1, $2, $3::jsonb)",
    [
      project,
      person.id,
      JSON.stringify({
        _sealed: sealSecret(JSON.stringify({ "src/owner.ts": fileText(person) }), keys, ""),
      }),
    ],
  );
  await q(
    "insert into project_agent_memory (user_id, project_id, sealed_notes) values ($1, $2, $3)",
    [person.id, project, sealSecret(`${person.name} likes short names`, keys, "")],
  );
  await q(
    `insert into project_schedules (id, user_id, project_id, instruction, every_minutes, next_run, enabled)
       values ($1, $2, $3, $4, 60, now() + interval '1 hour', true)`,
    [`schedule-${person.id}`, person.id, project, sealSecret("Run the checks", keys, "")],
  );
  await q(
    "insert into user_bots (id, user_id, name, repo, personality) values ($1, $2, $3, $4, $5)",
    [
      `bot-${person.id}`,
      person.id,
      sealSecret(`${person.name}'s bot`, keys, ""),
      "Hankaws/aperture",
      sealSecret("Patient", keys, ""),
    ],
  );
  await q(
    "insert into user_bot_chats (bot_id, user_id, entries, last_line, title) values ($1, $2, $3, $4, $5)",
    [
      `bot-${person.id}`,
      person.id,
      sealSecret(JSON.stringify([{ role: "user", text: `Hello from ${person.name}` }]), keys, ""),
      sealSecret(`Hello from ${person.name}`, keys, ""),
      sealSecret("First chat", keys, ""),
    ],
  );
  await q("insert into user_bot_memory (id, user_id, bot_id, text) values ($1, $2, $3, $4)", [
    `memory-${person.id}`,
    person.id,
    `bot-${person.id}`,
    sealSecret(`${person.name} works in TypeScript`, keys, ""),
  ]);
  // One job that ended, and one that was still running.
  await q(
    `insert into user_jobs (id, user_id, project_id, kind, instruction, status, result_text, finished_at)
       values ($1, $2, $3, 'composer', $4, 'done', $5, now())`,
    [
      `job-done-${person.id}`,
      person.id,
      project,
      sealSecret("Add a test", keys, ""),
      sealSecret("Added a test", keys, ""),
    ],
  );
  await q(
    `insert into user_jobs (id, user_id, project_id, kind, instruction, status, slot, payload)
       values ($1, $2, $3, 'composer', $4, 'running', $5, $6)`,
    [
      `job-running-${person.id}`,
      person.id,
      project,
      sealSecret("Rename things", keys, ""),
      n,
      sealSecret(secret.payload, keys, ""),
    ],
  );
  await q(
    `insert into sandbox_execution_approvals (id, user_id, project_id, script, script_sha256,
       workspace_sha256, hosts, expires_at) values ($1, $2, $3, 'npm test', 'a', 'b', '{}', now() + interval '5 minutes')`,
    [`approval-${person.id}`, person.id, project],
  );
}

async function seed(at: Site) {
  await on(at, async () => {
    for (const [n, person] of PEOPLE.entries()) await seedPerson(at, person, n);
    await at.query(
      `insert into "user" (id, name, email, "emailVerified") values ($1, 'Gone', $2, true)`,
      [GONE_BEFORE, `${GONE_BEFORE}@example.test`],
    );
  });
  await at.inTransaction((q) => q("select aperture_purge_account($1)", [GONE_BEFORE]));
  await at.query("insert into event_counts (day, event, n) values ('2026-12-24', 'open', 3)", []);
}

// ---------------------------------------------------------------------------------------------
// Looking at a database

/** Every copied row as its owner reads it, by table, in a fixed order. */
async function readable(at: Site): Promise<Record<string, Record<string, unknown>[]>> {
  return on(at, async () => {
    const tables: Record<string, Record<string, unknown>[]> = {};
    for (const { table } of COPIED) {
      const rows = await at.query(`select to_jsonb(r) as row from public.${quoted(table)} r`, []);
      tables[table] = rows.map(({ row }) => {
        const next = { ...(row as Record<string, unknown>) };
        for (const { column, files } of sealedColumns(table))
          next[column] = files
            ? openFiles(next[column])
            : openSecret(next[column] as string | null, secretKeys());
        return next;
      });
      tables[table].sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    }
    return tables;
  });
}

/** Tables, columns, constraints, indexes and triggers: the shape of the database. */
async function schemaOf(at: EmptyDatabase): Promise<string[]> {
  const parts = await Promise.all([
    at.query(
      `select 'column ' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable as line
         from information_schema.columns where table_schema = 'public'`,
      [],
    ),
    at.query(
      `select 'constraint ' || conrelid::regclass::text || ' ' || conname || ' ' || pg_get_constraintdef(oid) as line
         from pg_constraint where connamespace = 'public'::regnamespace`,
      [],
    ),
    at.query(
      "select 'index ' || indexname || ' ' || indexdef as line from pg_indexes where schemaname = 'public'",
      [],
    ),
    at.query(
      `select 'trigger ' || tgrelid::regclass::text || ' ' || tgname as line from pg_trigger
         where not tgisinternal`,
      [],
    ),
    at.query("select 'migration ' || name as line from public._migrations", []),
  ]);
  return parts.flatMap((rows) => rows.map((row) => String(row.line))).sort();
}

/** Everything stored in the database, as text, for looking for values that must not be there. */
async function storedText(at: EmptyDatabase): Promise<string> {
  const tables = await at.query(
    "select tablename from pg_tables where schemaname = 'public' order by tablename",
    [],
  );
  let text = "";
  for (const { tablename } of tables) {
    const rows = await at.query(
      `select coalesce(string_agg(t::text, ' '), '') as all_of_it from public.${quoted(String(tablename))} t`,
      [],
    );
    text += String(rows[0]!.all_of_it) + "\n";
  }
  return text;
}

async function count(at: EmptyDatabase, table: string): Promise<number> {
  const [row] = await at.query(`select count(*)::int as n from public.${quoted(table)}`, []);
  return Number(row!.n);
}

// ---------------------------------------------------------------------------------------------
// The restore gate: the real route, loaded with the app's "@/" paths

let routeLoading: Promise<RestoreRoute> | undefined;
type Handler = (ctx: { request: Request }) => Promise<Response>;
type RestoreRoute = { GET: Handler; POST: Handler };

function loadRestoreRoute(): Promise<RestoreRoute> {
  routeLoading ??= (async () => {
    const src = new URL("../../", import.meta.url);
    registerHooks({
      resolve(specifier, context, next) {
        if (specifier.startsWith("@/")) {
          const path = new URL(specifier.slice(2), src);
          const file = /\.[cm]?[jt]sx?$/.test(path.pathname) ? path : new URL(path.href + ".ts");
          return next(file.href, context);
        }
        if (
          (specifier.startsWith("./") || specifier.startsWith("../")) &&
          context.parentURL?.startsWith(src.href)
        ) {
          const url = new URL(specifier, context.parentURL);
          if (!/\.[cm]?[jt]sx?$/.test(url.pathname) && existsSync(new URL(url.href + ".ts")))
            return next(url.href + ".ts", context);
        }
        return next(specifier, context);
      },
    });
    // Not a literal, so the type checker does not pull the route file into this module.
    const routeFile = new URL("../../routes/api/restore.ts", import.meta.url).href;
    const loaded = (await import(routeFile)) as {
      Route: { options: { server: { handlers: RestoreRoute } } };
    };
    return loaded.Route.options.server.handlers;
  })();
  return routeLoading;
}

export type GateAnswer = { closed: string; method: "GET" | "POST"; status: number };

/**
 * Asks the restore route while the site is open, closed for a repair, and closed for a restore.
 * The first two must be refused with 404 before anything else is looked at.
 */
async function askGate(): Promise<{ answers: GateAnswer[]; refusedUnlessRestore: boolean }> {
  const route = await loadRestoreRoute();
  const before = process.env.APERTURE_CLOSED;
  const answers: GateAnswer[] = [];
  try {
    for (const closed of ["", "1", "restore"]) {
      if (closed) process.env.APERTURE_CLOSED = closed;
      else delete process.env.APERTURE_CLOSED;
      for (const method of ["GET", "POST"] as const) {
        const request = new Request("http://127.0.0.1/api/restore", { method });
        answers.push({
          closed: closed || "open",
          method,
          status: (await route[method]({ request })).status,
        });
      }
    }
  } finally {
    if (before === undefined) delete process.env.APERTURE_CLOSED;
    else process.env.APERTURE_CLOSED = before;
  }
  const refusedUnlessRestore = answers.every((a) =>
    a.closed === "restore" ? a.status !== 404 : a.status === 404,
  );
  return { answers, refusedUnlessRestore };
}

// ---------------------------------------------------------------------------------------------
// The exercise

export type RecoveryReport = {
  database: "PGLite (PostgreSQL in memory)";
  seeded: { accounts: number; projects: number; copiedRows: number; copyBytes: number };
  gate: { answers: GateAnswer[]; refusedUnlessRestore: boolean };
  checks: Record<string, boolean>;
  timings: StepTimings & { measuredRtoMs: number };
  recoveryPoint: {
    copyMade: string;
    lostAt: string;
    drillAgeMs: number;
    nightlyCadenceMs: number;
    worstCaseRpoMs: number;
    worstCaseWithOneMissedCopyMs: number;
  };
  targets: Targets & { approved: false };
  rpo: ObjectiveResult;
  rto: ObjectiveResult;
  passed: boolean;
};

export async function runRecoveryExercise(
  options: { targets?: Targets } = {},
): Promise<RecoveryReport> {
  const targets = options.targets ?? PROPOSED_TARGETS;
  const folder = mkdtempSync(join(tmpdir(), "aperture-recovery-drill-"));
  const checks: Record<string, boolean> = {};
  const source: Site = { ...(await emptyDatabase()), secret: randomBytes(32).toString("hex") };
  const target: Site = { ...(await emptyDatabase()), secret: randomBytes(32).toString("hex") };
  const journalDb = new PGlite();
  try {
    // 1. The site, and a separate journal of deleted accounts.
    await seed(source);
    await journalDb.exec(
      readFileSync(new URL("../../../ops/deletion-ledger.sql", import.meta.url), "utf8"),
    );
    const journal = { query: queryOf(journalDb) };
    const [{ id: ledger }] = (
      await journalDb.query<{ id: string }>(
        "select ledger_id::text as id from aperture_deletion_journal.state",
      )
    ).rows;
    const writer = remoteDeletionJournal(journal, ledger!, 0n);
    await writer.append(ownerDigest(GONE_BEFORE));

    // 2. The nightly copy, as the site makes it: packed, locked, with its receipt.
    const { secret, key } = await newKey();
    const [locked, backupMs] = await timed(() =>
      on(source, async () => {
        const stream = await sentCopy(
          async () => ({ query: source.query, release: () => undefined }),
          { version: "drill", site: "https://drill.example.test", key },
        );
        return Buffer.from(await new Response(stream).arrayBuffer());
      }),
    );
    const copyFile = join(folder, "aperture-drill.age");
    writeFileSync(copyFile, locked.subarray(0, locked.length - RECEIPT_BYTES), { mode: 0o600 });
    const receipt = JSON.parse(
      locked.subarray(locked.length - RECEIPT_BYTES).toString("utf8"),
    ) as Receipt;
    const snapshot = await readable(source);
    const snapshotSchema = await schemaOf(source);

    // 3. After the copy: Ann saves more, and Dana deletes her account.
    await on(source, () =>
      source.query(
        "update project_workspaces set files = $2::jsonb, revision = 2 where project_id = $1",
        [
          projectOf(PEOPLE[0]!),
          JSON.stringify({
            _sealed: sealSecret(
              JSON.stringify({ "src/owner.ts": "saved after the copy" }),
              secretKeys(),
              "",
            ),
          }),
        ],
      ),
    );
    await source.inTransaction((q) => q("select aperture_purge_account($1)", [GONE_AFTER]));
    await writer.append(ownerDigest(GONE_AFTER));
    const lostAt = new Date().toISOString();
    await source.close();

    // 4a. Open the copy and check it is whole.
    const [opened, decryptVerifyMs] = await timed(async () => {
      const file = readFileSync(copyFile);
      assert.equal(file.length, receipt.bytes, "the copy is as long as its receipt says");
      assert.equal(
        createHash("sha256").update(file).digest("hex"),
        receipt.sha256,
        "the copy has the receipt's checksum",
      );
      await assert.rejects(
        unlock(new Blob([file]).stream() as ReadableStream<Uint8Array>, (await newKey()).secret),
        "another key does not open the copy",
      );
      const packed = await unlock(new Blob([file]).stream() as ReadableStream<Uint8Array>, secret);
      const plain = gunzipSync(Buffer.from(await new Response(packed).arrayBuffer())).toString(
        "utf8",
      );
      async function* lines() {
        yield new TextEncoder().encode(plain);
      }
      const parts = readCopy(lines());
      const head = (await parts.next()).value as CopyHead;
      const rows: CopyRow[] = [];
      let end: CopyEnd;
      for (;;) {
        const next = await parts.next();
        if (next.done) {
          end = next.value;
          break;
        }
        if ("table" in next.value) rows.push(next.value);
      }
      return { head, rows, end, plain };
    });
    checks.copyWholeAndLocked = true;
    const copyText = opened.plain;
    const markers = PEOPLE.flatMap((person) => Object.values(leftOut(person)));
    checks.leftOutValuesAbsentFromCopy = markers.every((marker) => !copyText.includes(marker));
    checks.leftOutColumnsAbsentFromCopy = opened.rows.every((row) => {
      const without = Object.keys(COPIED.find((t) => t.table === row.table)?.without ?? {});
      return (
        COPIED.some((t) => t.table === row.table) && without.every((column) => !(column in row.row))
      );
    });
    checks.leftOutTablesAbsentFromCopy = opened.rows.every((row) => !(row.table in NOT_COPIED));
    assert.equal(await keyOf(secret), key);

    // 4b. The gate, and then the restore, only once the gate lets a restore through.
    const gate = await askGate();
    checks.restoreRefusedUnlessClosedForRestore = gate.refusedUnlessRestore;
    const [, restoreMs] = await timed(async () => {
      assert.ok(gate.refusedUnlessRestore, "the restore route is not fail-closed");
      const send = (step: Parameters<typeof packStep>[0], rows: readonly CopyRow[] = []) =>
        on(target, async () => {
          const { status, body } = await takeStep(packStep(step, rows), target.inTransaction);
          assert.equal(status, 200, String(body.error ?? ""));
          return body;
        });

      await send({ do: "start", head: opened.head });
      for (let i = 0; i < opened.rows.length; i += 50)
        await send({ do: "rows", copy: opened.head.id }, opened.rows.slice(i, i + 50));
      await send({ do: "end" });
    });

    // 5a. Compare right after the nightly restore, before the replay changes anything.
    const [, restoreVerifyMs] = await timed(() =>
      on(target, async () => {
        assert.deepEqual(await schemaOf(target), snapshotSchema, "the schema is not the same");
        checks.schemaMatches = true;
        const restored = await readable(target);
        const expected = structuredClone(snapshot);
        for (const { table, without = {} } of COPIED)
          for (const row of expected[table]!)
            for (const column of Object.keys(without)) row[column] = null;
        // A schedule comes back switched off, and a job that was running comes back stopped.
        const drop = (table: string, rows: Record<string, unknown>[]) =>
          rows.map((row) => {
            const next = { ...row };
            if (table === "project_schedules") next.enabled = false;
            if (
              table === "user_jobs" &&
              ["queued", "running", "paused", "stopped"].includes(String(next.status))
            ) {
              if (next.status !== "done") {
                next.status = "stopped";
                delete next.finished_at;
              }
            }
            return next;
          });
        const differences: string[] = [];
        for (const { table } of COPIED) {
          const sort = (rows: Record<string, unknown>[]) =>
            rows.sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
          try {
            assert.deepEqual(
              sort(drop(table, restored[table]!)),
              sort(drop(table, expected[table]!)),
            );
          } catch {
            differences.push(table);
          }
        }
        assert.deepEqual(differences, [], "restored tables differ from the snapshot");
        checks.restoredDataMatchesSnapshot = true;
        const files = restored
          .project_workspaces!.map((row) => JSON.stringify(row.files))
          .join(" ");
        checks.workSavedAfterCopyIsNotRestored = !files.includes("saved after the copy");
        for (const person of PEOPLE)
          assert.ok(files.includes(person.name), `\${person.name}'s files are missing`);
        const [sealed] = await target.query("select name from user_projects limit 1", []);
        checks.resealedWithNewSiteKey = String(sealed!.name).startsWith("aperture.v");
      }),
    );

    // Right after the nightly restore, the account deleted after the copy is back.
    const danaBack = await target.query(`select 1 from "user" where id = $1`, [GONE_AFTER]);
    checks.deletedAfterCopyReturnsBeforeReplay = danaBack.length === 1;

    // 5. Replay the journal's deletions with the isolated restore replay library.
    const [, deletionReplayMs] = await timed(async () => {
      await target.query(
        "insert into account_deletion_journal_binding (ledger_id, high_water) values ($1, 0)",
        [ledger],
      );
      const checkpoint = await readDeletionJournalSnapshot(journal, ledger!, "0");
      const replayOptions = {
        ledgerId: ledger!,
        exactHead: checkpoint.head,
        recoveryId: randomUUID(),
        expectedMigrations: MIGRATIONS,
        // Both databases exist only in this process.
        assertIsolated: async () => undefined,
      };
      const targetSql: JournalQuery = {
        query: <T>(text: string, params?: unknown[]) =>
          target.query(text, params ?? []) as Promise<T[]>,
      };
      const plan = await inspectIsolatedRestore(targetSql, journal, replayOptions);
      assert.equal(plan.status, "replay-required");
      await replayIsolatedRestore(targetSql, journal, replayOptions, {
        exactHead: checkpoint.head,
        isolationAndExternalReview: true,
        passwords: "keep",
      });
    });

    // 6. After the replay: deletions, sign-ins and saved keys.
    const [, postRestoreVerifyMs] = await timed(() =>
      on(target, async () => {
        const restored = await readable(target);
        for (const { table } of COPIED) {
          for (const row of restored[table]!)
            assert.ok(
              ![row.user_id, row.userId, table === "user" ? row.id : undefined].includes(
                GONE_AFTER,
              ),
              `${table} still has the account deleted after the copy`,
            );
        }
        const files = restored
          .project_workspaces!.map((row) => JSON.stringify(row.files))
          .join(" ");
        for (const person of PEOPLE.filter((p) => p.id !== GONE_AFTER))
          assert.ok(
            files.includes(person.name),
            `${person.name}'s files did not survive the replay`,
          );
        checks.survivorsIntactAfterReplay = true;

        const stored = await storedText(target);
        const sealedLeftOut = PEOPLE.flatMap((p) => Object.values(leftOut(p)));
        checks.leftOutValuesAbsentFromRestoredDatabase = sealedLeftOut.every(
          (marker) => !stored.includes(marker),
        );
        for (const table of [
          "session",
          "verification",
          "agent_tokens",
          "sandbox_execution_approvals",
        ])
          assert.equal(await count(target, table), 0, `${table} came back`);
        const [keys] = await target.query(
          `select count(grok_key)::int + count(github_token)::int + count(mcp_json)::int as n from user_settings`,
          [],
        );
        assert.equal(Number(keys!.n), 0, "a saved key came back");
        const [tokens] = await target.query(
          `select count("accessToken")::int + count("refreshToken")::int + count("idToken")::int as n from "account"`,
          [],
        );
        assert.equal(Number(tokens!.n), 0, "a sign-in token came back");
        checks.signInsAndSavedKeysAbsent = true;

        for (const gone of [GONE_BEFORE, GONE_AFTER]) {
          const fence = await target.query(
            "select 1 from account_deletion_fences where owner_hash = aperture_owner_hash($1)",
            [gone],
          );
          assert.equal(fence.length, 1, `the fence of ${gone} is missing`);
          assert.equal(
            (await target.query(`select 1 from "user" where id = $1`, [gone])).length,
            0,
            `${gone} came back`,
          );
          await assert.rejects(
            target.inTransaction((q) =>
              q(
                `insert into "user" (id, name, email, "emailVerified") values ($1, 'Again', $2, true)`,
                [gone, `${gone}-again@example.test`],
              ),
            ),
            (error: { code?: string }) => error.code === "PFD01",
            `${gone} could be made again`,
          );
        }
        checks.deletionFencesIntact = true;

        const running = await target.query(
          "select count(*)::int as n from user_jobs where status in ('queued', 'running', 'paused')",
          [],
        );
        assert.equal(Number(running[0]!.n), 0, "a job is still running");
        assert.equal(
          (await target.query("select 1 from project_schedules where enabled", [])).length,
          0,
          "a schedule is on",
        );
        checks.jobsStoppedAndSchedulesOff = true;

        // Each person's project is still their own, and readable with the new site's key.
        const owners = await target.query(
          "select user_id, count(*)::int as n from user_projects group by user_id order by user_id",
          [],
        );
        assert.deepEqual(
          owners.map((row) => row.user_id),
          PEOPLE.filter((p) => p.id !== GONE_AFTER)
            .map((p) => p.id)
            .sort(),
        );
        checks.ownersKeptApart = true;
      }),
    );

    const timings = {
      backupMs,
      decryptVerifyMs,
      restoreMs,
      deletionReplayMs,
      postRestoreVerifyMs: restoreVerifyMs + postRestoreVerifyMs,
    };
    const rtoMs = measuredRtoMs(timings);
    const worst = worstCaseRpoMs();
    const rpo = judge(worst, targets.rpoMs);
    const rto = judge(rtoMs, targets.rtoMs);
    const passed =
      Object.values(checks).every(Boolean) && rpo.verdict === "pass" && rto.verdict === "pass";
    return {
      database: "PGLite (PostgreSQL in memory)",
      seeded: {
        accounts: Number(opened.end.rows.user ?? 0),
        projects: Number(opened.end.rows.user_projects ?? 0),
        copiedRows: opened.rows.length,
        copyBytes: receipt.bytes,
      },
      gate,
      checks,
      timings: { ...timings, measuredRtoMs: rtoMs },
      recoveryPoint: {
        copyMade: opened.head.made,
        lostAt,
        drillAgeMs: recoveryPointAgeMs(opened.head.made, lostAt),
        nightlyCadenceMs: NIGHTLY_CADENCE_MS,
        worstCaseRpoMs: worst,
        worstCaseWithOneMissedCopyMs: worstCaseRpoMs({ missedCopies: 1 }),
      },
      targets: { ...targets, approved: false },
      rpo,
      rto,
      passed,
    };
  } finally {
    await source.close().catch(() => undefined);
    await target.close().catch(() => undefined);
    await journalDb.close().catch(() => undefined);
    rmSync(folder, { recursive: true, force: true });
  }
}
