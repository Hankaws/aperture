/**
 * Operator-only read export. Explicit separate reader credentials, externally
 * verified checkpoint and output path; no primary connection, no writes to DB,
 * no automatic recovery. Never echo digests, URLs, or driver errors.
 */
import pg from "pg";
import { randomBytes } from "node:crypto";
import { open, link, unlink } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import {
  journalConnectionUrl,
  ledgerId,
  journalHead,
  readDeletionJournalSnapshot,
} from "../src/lib/account/deletion-journal.ts";

async function main() {
  if (process.argv.length !== 3 || !process.argv[2])
    throw new Error("Explicit output file required");
  const output = resolve(process.argv[2]);
  const url = journalConnectionUrl(process.env.APERTURE_DELETION_LEDGER_READER_URL?.trim());
  const id = ledgerId(process.env.APERTURE_DELETION_LEDGER_ID?.trim());
  const minimum = journalHead(process.env.APERTURE_DELETION_LEDGER_MIN_HEAD?.trim()).toString();
  const client = new pg.Client({
    connectionString: url.href,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
    query_timeout: 35000,
  });
  let snapshot;
  try {
    await client.connect();
    await client.query("begin isolation level repeatable read read only");
    snapshot = await readDeletionJournalSnapshot(
      {
        query: async (text, args) => (await client.query(text, args)).rows,
      },
      id,
      minimum,
    );
    await client.query("commit");
  } finally {
    await client.end().catch(() => undefined);
  }
  // Atomic publication via exclusive link; a prior export is never overwritten.
  const temp = join(
    dirname(output),
    "." + basename(output) + "." + randomBytes(12).toString("hex"),
  );
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(JSON.stringify(snapshot) + "\n");
    await handle.sync();
    await handle.close();
    await link(temp, output);
  } finally {
    await handle.close().catch(() => undefined);
    await unlink(temp);
  }
  console.log("Verified deletion-journal prefix exported; checkpoint:", snapshot.head);
}

main().catch(() => {
  console.error(
    "Deletion journal export failed. Check explicit reader configuration, independent checkpoint, and new output path.",
  );
  process.exitCode = 1;
});
