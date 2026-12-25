/**
 * The owner's side of the nightly copies: docs/backup.md. It runs on the owner's own computer,
 * because the key that opens a copy is only there. Started without npm, whose PowerShell command
 * can lose the options after `--`.
 *
 *   node scripts/backup.ts key [file]      makes the key, once
 *   node scripts/backup.ts check <copy>    opens a copy and puts it into a database in memory
 *   node scripts/backup.ts restore <copy>  puts it into the site it was made from, closed for that
 *
 *   --key <file>        where the key is, if not in your home folder
 *   --site <address>    another site than the one the copy was made from
 *   --replace <number>  removes the accounts that site has now, which must be exactly this many
 */
import { randomBytes } from "node:crypto";
import { createReadStream, existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pipeline, Readable } from "node:stream";
import { parseArgs } from "node:util";
import { createGunzip } from "node:zlib";
import { readCopy, type CopyEnd, type CopyHead, type CopyRow } from "../src/lib/backup/copy.ts";
import { keyOf, newKey, unlock, unlockText } from "../src/lib/backup/lock.ts";
import { packStep, takeStep } from "../src/lib/backup/step.ts";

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
  const gunzip = createGunzip();
  pipeline(
    Readable.fromWeb(packed as Parameters<typeof Readable.fromWeb>[0]),
    gunzip,
    () => undefined,
  );
  yield* gunzip as AsyncIterable<Uint8Array>;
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

/** Hands one step to whatever takes the copy: a site, or the database that `check` makes. */
type Send = (...step: Parameters<typeof packStep>) => Promise<Record<string, unknown>>;

/** Puts all of a copy there, and returns how many rows each table has then. */
async function put(
  file: string,
  secret: string,
  send: Send,
  replace?: number,
): Promise<Record<string, number>> {
  let copy = "";
  let rows: CopyRow[] = [];
  let size = 0;
  const parts = readCopy(opened(file, secret));
  for (;;) {
    const next = await parts.next();
    if (next.done) {
      if (rows.length > 0) await send({ do: "rows", copy }, rows);
      const there = (await send({ do: "end" })).rows as Record<string, number>;
      const short = Object.entries(next.value.rows).filter(([table, n]) => !(there[table]! >= n));
      if (short.length === 0) return there;
      const missing = short.map(([table, n]) => `${table}: ${there[table] ?? 0} of ${n}`);
      throw new Sorry(`Not all of it arrived. ${missing.join(", ")}.`);
    }
    if ("format" in next.value) {
      copy = next.value.id;
      await send({ do: "start", head: next.value, replace });
      continue;
    }
    const length = JSON.stringify(next.value).length;
    if (size + length > STEP && rows.length > 0) {
      await send({ do: "rows", copy }, rows);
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

async function check(file: string, secret: string) {
  describe(await look(file, secret));
  // What a site saves, it seals with its own key. This one is gone when the check ends.
  process.env.BETTER_AUTH_SECRET = randomBytes(32).toString("hex");
  const { emptyDatabase } = await import("../src/lib/backup/empty-database.ts");
  const { inTransaction, close } = await emptyDatabase();
  try {
    const there = await put(file, secret, async (...step) => {
      const { status, body } = await takeStep(packStep(...step), inTransaction);
      if (status === 200) return body;
      throw new Sorry(
        `It does not go into the database of the version in this folder. ${body.error}`,
      );
    });
    console.log(`It is whole. All of it went into an empty database here: ${counted(there)}.`);
  } finally {
    await close();
  }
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
  const all = Object.values(copy.end.rows).reduce((sum, n) => sum + n, 0);
  let sent = 0;
  const send: Send = async (step, rows = []) => {
    const answer = await ask(url, {
      method: "POST",
      headers: { authorization: `Bearer ${open}`, "content-type": "application/gzip" },
      body: packStep(step, rows),
    });
    sent += rows.length;
    if (rows.length > 0) console.log(`${sent} of ${all} rows are in.`);
    return answer;
  };
  const there = await put(file, secret, send, replace);
  console.log(`All of it is in ${site}: ${counted(there)}.
Now open the site again. Everybody signs in anew, and saves their model keys and connects GitHub
again, as those are never copied. ${GUIDE}`);
}

const USAGE = `node scripts/backup.ts key [file]
node scripts/backup.ts check <copy> [--key <file>]
node scripts/backup.ts restore <copy> [--key <file>] [--site <address>] [--replace <number>]
What each does: ${GUIDE}`;

function given() {
  try {
    return parseArgs({
      allowPositionals: true,
      options: { key: { type: "string" }, site: { type: "string" }, replace: { type: "string" } },
    });
  } catch (error) {
    throw new Sorry(`${why(error)}\n\n${USAGE}`);
  }
}

async function main() {
  const { positionals, values } = given();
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
