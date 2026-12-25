/**
 * A copy of the database as text, one JSON value a line: a head that says where and when it was
 * made, a line for every row, and a last line that counts them. Without that last line it is not
 * whole. The rows come out readable, so whoever calls this locks them (lock.ts).
 */
import { randomUUID } from "node:crypto";
import { openFiles } from "../security/at-rest.ts";
import type { Query } from "../security/reencrypt.ts";
import { openSecret } from "../security/secret-box.ts";
import { secretKeys } from "../security/secrets.server.ts";
import { COPIED, quoted, sealedColumns } from "./tables.ts";

const FORMAT = "aperture-copy-1";

export type CopyHead = {
  format: typeof FORMAT;
  id: string;
  /** When it was read, as an ISO time. */
  made: string;
  /** The version of the site it was read from, and that site's address. */
  version: string;
  site: string;
  /** Every migration that had run there. */
  migrations: readonly string[];
};

/** `sealed`: columns this site could not open itself. They are kept as they were. */
export type CopyRow = { table: string; row: Record<string, unknown>; sealed?: string[] };

export type CopyEnd = { end: true; rows: Record<string, number>; unreadable: number };

const MANY = 200;
const FEW = 10;

/** The row as it is read by its owner, and the columns no key of this site opens. */
function open(table: string, row: Record<string, unknown>): CopyRow {
  const keys = secretKeys();
  const sealed: string[] = [];
  for (const { column, files } of sealedColumns(table)) {
    const stored = row[column];
    if (!stored) continue; // empty, or a column that is not copied
    const plain = files ? openFiles(stored) : openSecret(String(stored), keys);
    if (plain === null) sealed.push(column);
    else row[column] = plain;
  }
  return sealed.length > 0 ? { table, row, sealed } : { table, row };
}

/** A connection that nothing else uses, and how to give it back. */
export type Connect = () => Promise<{ query: Query; release(): void }>;

/**
 * Reads every copied table in a single transaction, so the copy shows the database at one moment
 * while people go on working. The transaction ends before the connection goes back, also when
 * whoever was reading stops half way.
 */
export async function* copyLines(
  connect: Connect,
  about: Pick<CopyHead, "made" | "version" | "site">,
): AsyncGenerator<string, void, undefined> {
  const end: CopyEnd = { end: true, rows: {}, unreadable: 0 };
  const { query, release } = await connect();
  try {
    await query("begin isolation level repeatable read read only", []);
    const ran = await query('select name from public."_migrations" order by name', []);
    const head: CopyHead = {
      format: FORMAT,
      id: randomUUID(),
      ...about,
      migrations: ran.map((row) => String(row.name)),
    };
    yield `${JSON.stringify(head)}\n`;
    for (const { table, columns, large } of COPIED) {
      end.rows[table] = 0;
      await query(
        `declare copied no scroll cursor for select to_jsonb(r) as row
           from (select ${columns.map(quoted).join(", ")} from public.${quoted(table)}) r`,
        [],
      );
      for (;;) {
        const rows = await query(`fetch ${large ? FEW : MANY} from copied`, []);
        if (rows.length === 0) break;
        for (const { row } of rows) {
          const line = open(table, row as Record<string, unknown>);
          end.rows[table] += 1;
          end.unreadable += line.sealed?.length ?? 0;
          yield `${JSON.stringify(line)}\n`;
        }
      }
      await query("close copied", []);
    }
    yield `${JSON.stringify(end)}\n`;
  } finally {
    // It only read, so there is nothing to keep.
    await query("rollback", []).catch(() => undefined);
    release();
  }
}

/** The lines of a copy, checked: its head first, rows of known shape, and an end that counts them. */
export async function* readCopy(
  source: AsyncIterable<Uint8Array>,
): AsyncGenerator<CopyHead | CopyRow, CopyEnd, undefined> {
  const counted: Record<string, number> = {};
  let head: CopyHead | null = null;
  let end: CopyEnd | null = null;
  for await (const line of lines(source)) {
    if (end) throw new Error("The copy goes on after its end.");
    const value = JSON.parse(line) as CopyHead | CopyRow | CopyEnd;
    if (!head) {
      if (!("format" in value) || value.format !== FORMAT)
        throw new Error("This is not a copy that this version can read.");
      head = value;
      yield value;
    } else if ("end" in value) {
      end = value;
    } else if ("table" in value) {
      counted[value.table] = (counted[value.table] ?? 0) + 1;
      yield value;
    } else {
      throw new Error("The copy has a line that is no row.");
    }
  }
  if (!end) throw new Error("The copy is not whole: its end is missing.");
  for (const [table, said] of Object.entries(end.rows))
    if (said !== (counted[table] ?? 0))
      throw new Error(`The copy says ${said} rows of ${table}, and holds ${counted[table] ?? 0}.`);
  return end;
}

async function* lines(source: AsyncIterable<Uint8Array>): AsyncGenerator<string, void, undefined> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let held = "";
  for await (const bytes of source) {
    const parts = (held + decoder.decode(bytes, { stream: true })).split("\n");
    held = parts.pop()!;
    yield* parts;
  }
  held += decoder.decode();
  if (held) throw new Error("The copy is not whole: it ends within a line.");
}
