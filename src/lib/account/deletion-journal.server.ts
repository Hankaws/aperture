import type { JournalQuery, DeletionJournal } from "./deletion-journal.ts";
import {
  journalHead,
  previewDeletionJournal,
  remoteDeletionJournal,
  writerConfiguration,
} from "./deletion-journal.ts";

/** No app request provisions or migrates the independent database.
 * Validate its binding and reachability before touching the payment provider.
 */
export async function openDeletionJournal(
  primary: JournalQuery,
): Promise<DeletionJournal & { close: () => Promise<void> }> {
  const config = writerConfiguration(process.env);
  const [binding] = await primary.query<{ ledger_id: string; head: string }>(
    "select ledger_id::text,high_water::text as head from account_deletion_journal_binding where singleton",
  );
  if (!config) {
    // A database that has had a journal is never deleted from without it.
    if (binding) throw new Error("This database is bound to a deletion journal.");
    return { ...previewDeletionJournal, async close() {} };
  }
  if (binding?.ledger_id !== config.ledgerId)
    throw new Error("Deletion journal is not bound to the primary database.");
  const minimum = journalHead(binding.head);
  const { Client } = await import("pg");
  const client = new Client({
    connectionString: config.url.href,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
    query_timeout: 12000,
  });
  let disconnected = false;
  // pg emits connection errors while idle between preflight and provider work.
  client.on("error", () => {
    disconnected = true;
  });
  const close = async () => {
    await client.end().catch(() => undefined);
  };
  try {
    await client.connect();
    const journal = remoteDeletionJournal(
      {
        query: async <T>(text: string, params?: unknown[]) => {
          if (disconnected) throw new Error("Independent deletion journal disconnected.");
          return (await client.query(text, params)).rows as T[];
        },
      },
      config.ledgerId,
      minimum,
    );
    await journal.probe();
    return { ...journal, close };
  } catch {
    await close();
    throw new Error("Independent deletion journal is unavailable.");
  }
}
