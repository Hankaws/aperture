import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { openFiles, sealFiles } from "../security/at-rest.ts";
import type { Query } from "../security/reencrypt.ts";
import { openSecret, sealSecret } from "../security/secret-box.ts";
import { secretKeys } from "../security/secrets.server.ts";
import { copyLines, readCopy, type CopyEnd, type CopyHead, type CopyRow } from "./copy.ts";
import {
  CannotRestore,
  endRestore,
  LEAVES_ROWS,
  misfit,
  putRows,
  startRestore,
} from "./restore.ts";
import { COPIED, NOT_COPIED, sealedColumns } from "./tables.ts";

const MIGRATIONS = readdirSync(new URL("../../../migrations/", import.meta.url))
  .filter((name) => name.endsWith(".sql"))
  .sort();

type Database = { pg: PGlite; query: Query; secret: string };

async function database(secret: string): Promise<Database> {
  const pg = new PGlite();
  await pg.exec("create table _migrations (name text primary key)");
  for (const name of MIGRATIONS) {
    await pg.exec(readFileSync(new URL(`../../../migrations/${name}`, import.meta.url), "utf8"));
    await pg.query("insert into _migrations values ($1)", [name]);
  }
  const query: Query = async (text, params) =>
    (await pg.query<Record<string, unknown>>(text, params)).rows;
  return { pg, query, secret };
}

/** Runs as the site does that has this database: with its own key for what it seals. */
async function on<T>(at: Database, work: (query: Query) => Promise<T>): Promise<T> {
  const before = process.env.BETTER_AUTH_SECRET;
  process.env.BETTER_AUTH_SECRET = at.secret;
  try {
    return await work(at.query);
  } finally {
    process.env.BETTER_AUTH_SECRET = before ?? "";
  }
}

const step = <T>(at: Database, work: (query: Query) => Promise<T>) =>
  on(at, async (query) => {
    await query("begin isolation level read committed", []);
    try {
      const result = await work(query);
      await query("commit", []);
      return result;
    } catch (error) {
      await query("rollback", []);
      throw error;
    }
  });

/** What the tables ask for; everything else gets a value made from its name. */
const ALLOWED: Record<string, unknown> = {
  "project_autonomy_policies.mode": "autonomous",
  "user_autonomy_policies.mode": "manual",
  "project_second_models.source": "openai",
  "project_budgets.seconds": 120,
  "project_schedules.every_minutes": 45,
  "user_jobs.status": "done",
  "user_jobs.kind": "composer",
  "user_jobs.agent_id": null,
  "user_settings.billing_operation_kind": "checkout",
  "user_settings.billing_org_id": "billing_orgs-ann",
};
const NAMED: Record<string, (owner: string) => string> = {
  user_id: (owner) => owner,
  userId: (owner) => owner,
  project_id: (owner) => `project-${owner}`,
  bot_id: (owner) => `user_bots-${owner}`,
};

let n = 0;
function value(table: string, column: string, type: string, owner: string, copied: boolean) {
  const name = `${table}.${column}`;
  if (name in ALLOWED) return ALLOWED[name];
  if (name === "user.id") return owner;
  if (name === "user_projects.id") return `project-${owner}`;
  if (column in NAMED) return NAMED[column]!(owner);
  if (column === "id" && type === "text") return `${table}-${owner}`;
  n += 1;
  const sealed = sealedColumns(table).find((c) => c.column === column);
  const text = `${copied ? "" : "LEFT OUT "}${name} of ${owner}\u0000 — “ünï”`;
  if (sealed?.files) return sealFiles({ "src/a.ts": text, "b.txt": "" });
  if (sealed) return sealSecret(text, secretKeys(), "");
  if (type === "text") return text.replace("\u0000", "");
  if (type.startsWith("timestamp")) return `2026-02-03T04:05:06.${String(100_000 + n)}Z`;
  if (type === "date") return new Date(Date.UTC(2026, 0, n)).toISOString().slice(0, 10);
  if (type === "boolean") return n % 2 === 0;
  if (type === "jsonb") return JSON.stringify({ note: { n } });
  if (type === "bytea") return new Uint8Array(32).fill(n % 251);
  if (type === "ARRAY") return ["example.test"];
  return n;
}

/** One row in every table for each owner, with a value of its own in every column. */
async function fill(at: Database, owners: string[]) {
  const all = (await at.query(
    `select table_name as "table", column_name as "column", data_type as "type"
       from information_schema.columns where table_schema = 'public' order by ordinal_position`,
    [],
  )) as { table: string; column: string; type: string }[];
  const order = [...COPIED.map((t) => t.table), "session", "verification", "agent_tokens"].concat(
    "rate_limit_counts",
    "sandbox_execution_approvals",
  );
  for (const owner of owners)
    for (const table of order) {
      const copied = COPIED.find((t) => t.table === table)?.columns;
      const own = all.filter((c) => c.table === table);
      await at.query(
        `insert into "${table}" (${own.map((c) => `"${c.column}"`).join(", ")})
           overriding system value values (${own.map((_, i) => `$${i + 1}`).join(", ")})`,
        own.map((c) => value(table, c.column, c.type, owner, copied?.includes(c.column) ?? false)),
      );
    }
}

/** Every copied row as its owner would read it, by table. */
async function readable(at: Database): Promise<Record<string, Record<string, unknown>[]>> {
  return on(at, async (query) => {
    const tables: Record<string, Record<string, unknown>[]> = {};
    for (const { table } of COPIED) {
      const rows = await query(`select to_jsonb(r) as row from "${table}" r order by r::text`, []);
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

const about = { made: "2026-12-25T02:17:00.000Z", version: "9.9.9", site: "https://a.example" };

const connect = (query: Query) => async () => ({ query, release: () => undefined });

async function copyOf(at: Database): Promise<string[]> {
  return on(at, async (query) => {
    const lines: string[] = [];
    for await (const line of copyLines(connect(query), about)) lines.push(line);
    return lines;
  });
}

async function read(lines: readonly string[], bytesAtOnce = 1000) {
  const bytes = Buffer.from(lines.join(""));
  async function* source() {
    for (let i = 0; i < bytes.length; i += bytesAtOnce) yield bytes.subarray(i, i + bytesAtOnce);
  }
  const rows: CopyRow[] = [];
  let head: CopyHead | null = null;
  const parts = readCopy(source());
  for (;;) {
    const next = await parts.next();
    if (next.done) return { head: head!, rows, end: next.value as CopyEnd };
    if ("format" in next.value) head = next.value;
    else rows.push(next.value);
  }
}

const NOW = "2026-12-26T08:00:00+00:00";

let from: Database;
let to: Database;
let lines: string[];

before(async () => {
  [from, to] = await Promise.all([
    database("the site's secret"),
    database("another site's secret"),
  ]);
  await on(from, () => fill(from, ["ann", "bob"]));
  lines = await copyOf(from);
});
after(() => Promise.all([from.pg.close(), to.pg.close()]));

test("every table and column is either copied or left out for a reason", async () => {
  const have = (await from.query(
    `select table_name || '.' || column_name as name from information_schema.columns
      where table_schema = 'public'`,
    [],
  )) as { name: string }[];
  const decided = COPIED.flatMap(({ table, columns, without = {} }) => {
    const all = [...columns, ...Object.keys(without)];
    assert.equal(new Set(all).size, all.length, `${table} names a column twice`);
    return all.map((column) => `${table}.${column}`);
  });
  const open = have.map((c) => c.name).filter((name) => !(name.split(".")[0]! in NOT_COPIED));
  assert.deepEqual(
    [...decided].sort(),
    [...open].sort(),
    "Say in src/lib/backup/tables.ts whether the nightly copy holds the new column or table.",
  );
});

test("a copy can be read, and holds nothing that signs somebody in", async () => {
  const { head, rows, end } = await read(lines);
  assert.deepEqual(head.migrations, MIGRATIONS);
  assert.equal(head.version, "9.9.9");
  assert.equal(end.unreadable, 0);
  assert.equal(end.rows.user, 2);
  assert.equal(rows.length, COPIED.length * 2);
  const text = lines.join("");
  assert.doesNotMatch(text, /LEFT OUT|aperture\.v[12]:/);
  const project = rows.find((r) => r.table === "project_workspaces")!;
  assert.deepEqual(project.row.files, {
    "src/a.ts": "project_workspaces.files of ann\u0000 — “ünï”",
    "b.txt": "",
  });
});

test("put back on another site, everything is there again, under that site's key", async () => {
  const { head, rows } = await read(lines);
  assert.deepEqual(await step(to, (query) => startRestore(query, head)), { accounts: 0 });
  // In pieces that cut through tables, and one of them twice, as after a lost answer.
  for (const [a, b] of [
    [0, 7],
    [7, 30],
    [7, 30],
    [30, rows.length],
  ] as const)
    await step(to, (query) => putRows(query, head.id, rows.slice(a, b), NOW));
  const counts = await step(to, (query) => endRestore(query));
  assert.deepEqual(counts, (await read(lines)).end.rows);

  const was = await readable(from);
  const is = await readable(to);
  for (const { table, without = {} } of COPIED)
    for (const row of was[table]!) {
      for (const column of Object.keys(without)) row[column] = null;
      if (table === "project_schedules") row.enabled = false;
    }
  assert.deepEqual(is, was);

  const [stored] = await to.query("select name from user_projects", []);
  assert.match(String(stored!.name), /^aperture\.v1:/);
  assert.equal(openSecret(String(stored!.name), secretKeys()), null, "sealed with that site's key");
  assert.deepEqual(await to.query("select * from user_job_events", []), [], "no old news");
  const [next] = await to.query(
    "select nextval(pg_get_serial_sequence('project_execution_policy_events', 'id'))::int as id",
    [],
  );
  assert.ok(Number(next!.id) > 1, "the next row gets a number of its own");
  const [mark] = await to.query("select recovery_id from credential_recovery", []);
  assert.equal(mark!.recovery_id, head.id);
});

test("a deleted account stays deleted, work in progress comes back stopped, schedules off", async () => {
  await from.query(
    `insert into "user" (id, name, email, "emailVerified")
    values ('gone', 'Gone', 'gone@example.test', true)`,
    [],
  );
  await step(from, (query) => query("select aperture_purge_account('gone')", []));
  await from.query(
    "update user_jobs set status = 'running', slot = 0, finished_at = null, result_memory_receipt = null where user_id = 'bob'",
    [],
  );
  await from.query("update project_schedules set enabled = true", []);

  const { head, rows } = await read(await copyOf(from));
  await step(to, (query) => startRestore(query, head, 2));
  await step(to, (query) => putRows(query, head.id, rows, NOW));
  await step(to, (query) => endRestore(query));

  await assert.rejects(to.query("insert into user_settings (user_id) values ('gone')", []), {
    code: "PFD01",
  });
  const jobs = await to.query(
    "select user_id, status, finished_at = $1::timestamptz as now from user_jobs order by user_id",
    [NOW],
  );
  assert.deepEqual(jobs, [
    { user_id: "ann", status: "done", now: false },
    { user_id: "bob", status: "stopped", now: true },
  ]);
  const on = await to.query("select id from project_schedules where enabled", []);
  assert.deepEqual(on, []);
});

test("what this site cannot open itself is copied as it is, counted, and put back as it was", async () => {
  const other = sealSecret(
    "from another key",
    { ...secretKeys(), legacy: Buffer.alloc(32, 7) },
    "",
  );
  await from.query("update user_projects set name = $1 where user_id = 'ann'", [other]);
  await from.query("update project_workspaces set files = $1::jsonb where user_id = 'ann'", [
    JSON.stringify({ _sealed: other }),
  ]);
  const { head, rows, end } = await read(await copyOf(from));
  assert.equal(end.unreadable, 2);
  assert.deepEqual(
    rows.filter((r) => r.sealed).map((r) => [r.table, r.sealed]),
    [
      ["user_projects", ["name"]],
      ["project_workspaces", ["files"]],
    ],
  );
  await step(to, (query) => startRestore(query, head, 2));
  await step(to, (query) => putRows(query, head.id, rows, NOW));
  const [back] = await to.query(
    `select p.name, w.files from user_projects p join project_workspaces w on w.project_id = p.id
      where p.user_id = 'ann'`,
    [],
  );
  assert.deepEqual(back, { name: other, files: { _sealed: other } });
});

test("more rows than are read at once arrive once each", async () => {
  await from.query(
    `insert into user_projects (id, user_id, name)
       select 'many-' || i, 'ann', 'Plain name ' || i from generate_series(1, 450) i`,
    [],
  );
  await from.query(
    `insert into project_workspaces (project_id, user_id, files)
       select 'many-' || i, 'ann', jsonb_build_object('a.ts', repeat('x', 9000)) from generate_series(1, 23) i`,
    [],
  );
  const { rows, end } = await read(await copyOf(from), 64 * 1024);
  const ids = rows.filter((r) => r.table === "user_projects").map((r) => r.row.id);
  assert.equal(new Set(ids).size, 452);
  assert.equal(ids.length, 452);
  assert.equal(end.rows.project_workspaces, 25);
});

test("a copy that is cut short or changed is not taken for a whole one", async () => {
  const whole = lines.join("");
  for (const at of [0, 1, 5, lines.length - 1])
    await assert.rejects(read(lines.slice(0, at)), /not whole/, `cut after line ${at}`);
  await assert.rejects(read([whole.slice(0, -1)]), /not whole/, "the last byte is gone");
  await assert.rejects(read(lines.filter((_, i) => i !== 3)), /says 2 rows of/);
  await assert.rejects(read(lines.slice(1)), /not a copy/);
  await assert.rejects(read([...lines, lines[1]!]), /goes on after its end/);
});

test("a site that people use is left alone unless the owner says how many accounts go", async () => {
  const { head, rows } = await read(lines);
  const accounts = async () => (await to.query('select id from "user" order by id', [])).length;
  const refused = (replace: number | undefined, words: RegExp) =>
    assert.rejects(
      step(to, (query) => startRestore(query, head, replace)),
      (error: Error) => {
        assert.ok(error instanceof CannotRestore);
        assert.match(error.message, words);
        return true;
      },
    );
  await refused(undefined, /has 2 accounts already.*--replace 2$/);
  await refused(3, /has 2 accounts already/);
  assert.equal(await accounts(), 2);
  await assert.rejects(
    step(to, (query) => putRows(query, head.id, rows, NOW)),
    /not waiting for this copy/,
  );

  await to.query(
    `insert into "user" (id, name, email, "emailVerified")
    values ('new', 'New here', 'new@example.test', true)`,
    [],
  );
  await to.query(
    "insert into user_projects (id, user_id, name) values ('p-new', 'new', 'New')",
    [],
  );
  await refused(2, /has 3 accounts already/);
  await step(to, (query) => startRestore(query, head, 3));
  assert.equal(await accounts(), 0);
  assert.deepEqual(await to.query("select id from user_projects", []), []);

  // Begun, and broken off: the same copy goes on where it was.
  await step(to, (query) => putRows(query, head.id, rows.slice(0, 5), NOW));
  assert.deepEqual(await step(to, (query) => startRestore(query, head)), { accounts: 2 });
  await step(to, (query) => putRows(query, head.id, rows, NOW));
  assert.deepEqual(await step(to, (query) => endRestore(query)), {
    ...(await read(lines)).end.rows,
    account_deletion_fences: 3, // and the one from a test before: deleted accounts stay deleted
  });
});

test("a site with a journal of deleted accounts is put back another way", async () => {
  const { head } = await read(lines);
  await to.query(
    "insert into account_deletion_journal_binding (ledger_id, high_water) values ($1, 0)",
    [randomUUID()],
  );
  await assert.rejects(
    step(to, (query) => startRestore(query, head, 2)),
    /docs\/disaster-recovery\.md/,
  );
  await to.query("delete from account_deletion_journal_binding", []);
});

test("rows this version does not know are refused, not dropped", async () => {
  const { head } = await read(lines);
  const put = (row: CopyRow) => step(to, (query) => putRows(query, head.id, [row], NOW));
  await assert.rejects(put({ table: "session", row: { id: "s" } }), /keeps no table session/);
  await assert.rejects(
    put({ table: "user_agents", row: { id: "a", token_enc: "t" } }),
    /keeps no token_enc in user_agents/,
  );
});

test("a copy fits the tables it was made from, and later ones that leave its rows alone", () => {
  const copy = { version: "0.57.0", migrations: MIGRATIONS };
  assert.equal(misfit(copy, MIGRATIONS), null);
  assert.match(misfit(copy, MIGRATIONS.slice(0, -1))!, /from a newer version.*version 0\.57\.0/);
  assert.match(misfit(copy, [...MIGRATIONS, "0999_x.sql"])!, /have changed since: 0999_x\.sql/);
});

/** Migrations that change rows from before them: a copy without them does not fit any more. */
const CHANGES_ROWS: string[] = [];

test("every migration since copies began says what it means for an older copy", () => {
  for (const name of MIGRATIONS.filter((file) => file > "0055_"))
    assert.ok(
      name.startsWith("0055_") || LEAVES_ROWS.includes(name) || CHANGES_ROWS.includes(name),
      `${name}: does it leave every saved row as it was? Then name it in LEAVES_ROWS in src/lib/backup/restore.ts, else in CHANGES_ROWS here.`,
    );
});
