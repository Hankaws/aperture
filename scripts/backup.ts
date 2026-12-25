/**
 * The owner's side of the nightly copies: docs/backup.md. It runs on the owner's own computer,
 * because the key that opens a copy is only there.
 *
 *   npm run -s backup -- key [file]      makes the key, once
 *   npm run -s backup -- check <copy>    opens a copy and puts it into a database in memory
 *   npm run -s backup -- restore <copy>  puts it into the site it was made from, closed for that
 *
 *   --key <file>        where the key is, if not in your home folder
 *   --site <address>    another site than the one the copy was made from
 *   --replace <number>  removes the accounts that site has now, which must be exactly this many
 */
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { parseArgs } from "node:util";
import { gzipSync } from "node:zlib";
import { readCopy, type CopyEnd, type CopyHead, type CopyRow } from "../src/lib/backup/copy.ts";
import { keyOf, newKey, unlock, unlockText } from "../src/lib/backup/lock.ts";
import { endRestore, putRows, startRestore } from "../src/lib/backup/restore.ts";
import type { Query } from "../src/lib/security/reencrypt.ts";

/** Said as it is, without a stack: the person can do something about it. */
class Sorry extends Error {}

const KEY_FILE = join(homedir(), "aperture-backup-key.txt");
const GUIDE = "https://github.com/Hankaws/aperture/blob/main/docs/backup.md";

/** Characters sent at once. A host such as Vercel takes no more than 4.5 MB in one request. */
const STEP = 3_000_000;

async function makeKey(file: string) {
  if (existsSync(file))
    throw new Sorry(
      `${file} is there already. Without the key in it, no copy locked for it can be opened, so it is left alone. Give another name to make a second key.`,
    );
  const { secret, key } = await newKey();
  // As age-keygen writes it, so the age tool can use the file too.
  const made = new Date().toISOString();
  writeFileSync(file, `# created: ${made}\n# public key: ${key}\n${secret}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  console.log(`Your key is in ${file}.
Keep it in a second place too, such as your password manager. Without it nobody can open a copy,
and it cannot be made again. Give it to nobody.

This half of it only locks. It is no secret, and the site needs it:

${key}`);
}

function readKey(file: string): string {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Sorry(`There is no key at ${file}. Say where it is with --key.`);
  }
  const secret = /^AGE-SECRET-KEY-PQ-1\w+$/m.exec(text)?.[0];
  if (!secret) throw new Sorry(`${file} has no key for copies in it: a line AGE-SECRET-KEY-PQ-1…`);
  return secret;
}

async function* opened(file: string, secret: string): AsyncGenerator<Uint8Array> {
  if (!existsSync(file)) throw new Sorry(`There is no file ${file}.`);
  const locked = Readable.toWeb(createReadStream(file)) as ReadableStream<Uint8Array>;
  const packed = await unlock(locked, secret).catch((error: unknown) => {
    throw new Sorry(`${file} is no copy, or it was locked for another key (${why(error)}).`);
  });
  const gunzip = new DecompressionStream("gzip") as ReadableWritablePair<Uint8Array, Uint8Array>;
  const reader = packed.pipeThrough(gunzip).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    yield value;
  }
}

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Reads all of it, so that nothing is done with a copy that turns out to be broken at its end. */
async function look(file: string, secret: string): Promise<{ head: CopyHead; end: CopyEnd }> {
  const parts = readCopy(opened(file, secret));
  try {
    const head = (await parts.next()).value as CopyHead;
    for (;;) {
      const next = await parts.next();
      if (next.done) return { head, end: next.value };
    }
  } catch (error) {
    if (error instanceof Sorry) throw error;
    throw new Sorry(`This copy is damaged, so use another one. ${why(error)}`);
  }
}

/** Something that takes a copy: a site, or the database that `check` makes. */
type Taker = {
  start(head: CopyHead): Promise<unknown>;
  rows(copy: string, rows: CopyRow[]): Promise<unknown>;
  /** How many rows each table has then. */
  end(): Promise<Record<string, number>>;
};

async function put(file: string, secret: string, into: Taker): Promise<Record<string, number>> {
  let copy = "";
  let rows: CopyRow[] = [];
  let size = 0;
  const parts = readCopy(opened(file, secret));
  for (;;) {
    const next = await parts.next();
    if (next.done) {
      if (rows.length > 0) await into.rows(copy, rows);
      const there = await into.end();
      const missing = Object.entries(next.value.rows).filter(([table, n]) => !(there[table]! >= n));
      if (missing.length > 0)
        throw new Sorry(
          `Not all of it arrived. ${missing.map(([table, n]) => `${table}: ${there[table] ?? 0} of ${n}`).join(", ")}.`,
        );
      return there;
    }
    if ("format" in next.value) {
      copy = next.value.id;
      await into.start(next.value);
      continue;
    }
    const length = JSON.stringify(next.value).length;
    if (size + length > STEP && rows.length > 0) {
      await into.rows(copy, rows);
      rows = [];
      size = 0;
    }
    rows.push(next.value);
    size += length;
  }
}

const NAMES: [table: string, one: string, many: string][] = [
  ["user", "account", "accounts"],
  ["user_projects", "project", "projects"],
  ["user_bots", "bot", "bots"],
  ["user_jobs", "background job", "background jobs"],
];
const counted = (rows: Record<string, number>) =>
  NAMES.map(([table, one, many]) => `${rows[table]} ${rows[table] === 1 ? one : many}`).join(", ");

const time = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

function describe({ head, end }: { head: CopyHead; end: CopyEnd }) {
  console.log(`Copy of ${time(head.made)}, from ${head.site}, version ${head.version}.`);
  if (end.unreadable > 0)
    console.log(
      `The site could not open ${end.unreadable} of its saved values when it made the copy. They are in it as they were.`,
    );
}

/** An empty database in memory, with the tables of the version in this folder. */
async function emptyDatabase(): Promise<Query> {
  const { PGlite } = await import("@electric-sql/pglite");
  const pg = new PGlite();
  const folder = new URL("../migrations/", import.meta.url);
  await pg.exec("create table _migrations (name text primary key)");
  for (const name of readdirSync(folder).sort()) {
    if (!name.endsWith(".sql")) continue;
    await pg.exec(readFileSync(new URL(name, folder), "utf8"));
    await pg.query("insert into _migrations values ($1)", [name]);
  }
  return async (text, params) => (await pg.query<Record<string, unknown>>(text, params)).rows;
}

async function check(file: string, secret: string) {
  const copy = await look(file, secret);
  describe(copy);
  // What a site seals, it seals with its own key. This one is gone when the check ends.
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
  const query = await emptyDatabase();
  const step = async <T>(work: () => Promise<T>): Promise<T> => {
    await query("begin", []);
    const result = await work();
    await query("commit", []);
    return result;
  };
  const now = new Date().toISOString();
  const there = await put(file, secret, {
    start: (head) => step(() => startRestore(query, head)),
    rows: (id, rows) => step(() => putRows(query, id, rows, now)),
    end: () => step(() => endRestore(query)),
  });
  console.log(`It is whole. All of it went into an empty database here: ${counted(there)}.`);
}

/** Asks again a few times when the network or the host fails: every step can be sent twice. */
async function ask(url: string, init?: RequestInit): Promise<Record<string, unknown>> {
  for (let left = 3; ; left -= 1) {
    const answer = await fetch(url, init).catch((error: unknown) => why(error));
    const again = typeof answer === "string" || answer.status === 502 || answer.status === 504;
    if (again && left > 0) {
      await new Promise((resolve) => setTimeout(resolve, (4 - left) * 2_000));
      continue;
    }
    if (typeof answer === "string") throw new Sorry(`${url} cannot be reached (${answer}).`);
    const body = (await answer.json().catch(() => ({}))) as Record<string, unknown>;
    if (answer.ok) return body;
    throw new Sorry(
      answer.status === 413
        ? "The host takes no request of this size. One row of the copy is too large for it."
        : String(body.error ?? `${url} answered ${answer.status}.`),
    );
  }
}

async function restore(file: string, secret: string, to?: string, replace?: number) {
  const copy = await look(file, secret);
  describe(copy);
  const site = new URL(to ?? copy.head.site).origin;
  const url = `${site}/api/restore`;
  const { pass } = await ask(url);
  const open = await unlockText(Buffer.from(String(pass), "base64"), secret).catch(() => {
    throw new Sorry(`${site} makes its copies for another key than this one.`);
  });
  const say = (step: object, rows: CopyRow[] = []) =>
    ask(url, {
      method: "POST",
      headers: { authorization: `Bearer ${open}`, "content-type": "application/gzip" },
      body: gzipSync([step, ...rows].map((line) => JSON.stringify(line)).join("\n")),
    });
  let sent = 0;
  const all = Object.values(copy.end.rows).reduce((sum, n) => sum + n, 0);
  const there = await put(file, secret, {
    start: (head) => say({ do: "start", head, replace }),
    rows: async (id, rows) => {
      await say({ do: "rows", copy: id }, rows);
      sent += rows.length;
      console.log(`${sent} of ${all} rows are in.`);
    },
    end: async () => (await say({ do: "end" })).rows as Record<string, number>,
  });
  console.log(`All of it is in ${site}: ${counted(there)}.
Now open the site again. Everybody signs in anew, and saves their model keys and connects GitHub
again, as those are never copied. ${GUIDE}`);
}

const USAGE = `npm run -s backup -- key [file]
npm run -s backup -- check <copy> [--key <file>]
npm run -s backup -- restore <copy> [--key <file>] [--site <address>] [--replace <number>]
What each does: ${GUIDE}`;

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { key: { type: "string" }, site: { type: "string" }, replace: { type: "string" } },
  });
  const [what, file, ...more] = positionals;
  if (more.length > 0) throw new Sorry(USAGE);
  if (what === "key") return makeKey(file ?? KEY_FILE);
  if (!file || (what !== "check" && what !== "restore")) throw new Sorry(USAGE);
  const secret = readKey(values.key ?? KEY_FILE);
  await keyOf(secret).catch(() => {
    throw new Sorry(`The key in ${values.key ?? KEY_FILE} is damaged. Take your second one.`);
  });
  if (what === "check") return check(file, secret);
  if (values.replace !== undefined && !/^\d+$/.test(values.replace)) throw new Sorry(USAGE);
  await restore(
    file,
    secret,
    values.site,
    values.replace === undefined ? undefined : Number(values.replace),
  );
}

main().catch((error: unknown) => {
  console.error(error instanceof Sorry ? error.message : error);
  process.exitCode = 1;
});
