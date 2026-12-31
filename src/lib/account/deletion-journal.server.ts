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
  let stage: "configuration" | "primary-binding" | "connect" | "probe" = "configuration";
  try {
    return await open();
  } catch (error) {
    // The configuration/binding exceptions remain fixed operator messages.
    if (stage === "configuration" || stage === "primary-binding") throw error;
    // Connection/probe errors were classified in open(); never retain the raw
    // driver error, which could contain credentials or SQL values.
    return unavailable();
  }

  async function open() {
    try {
      const config = writerConfiguration(process.env);
      stage = "primary-binding";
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
      stage = "connect";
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
        stage = "probe";
        await journal.probe();
        return { ...journal, close };
      } catch (error) {
        await close();
        throw error;
      }
    } catch (error) {
      // Log only fixed labels. The driver may include credentials, addresses or
      // SQL values in its error fields.
      console.warn(
        "[account] deletion journal preflight failed:",
        stage,
        journalFailureCategory(error),
      );
      throw error;
    }
  }
}

function unavailable(): never {
  throw new Error("Independent deletion journal is unavailable.");
}

/** Never return driver messages, SQL, addresses or arbitrary error codes to logs. */
export function journalFailureCategory(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  switch (code) {
    case "28P01":
    case "28000":
      return "authentication";
    case "42501":
      return "permission";
    case "3D000":
      return "database";
    case "ERR_TLS_CERT_ALTNAME_INVALID":
    case "UNABLE_TO_VERIFY_LEAF_SIGNATURE":
    case "UNABLE_TO_GET_ISSUER_CERT_LOCALLY":
    case "SELF_SIGNED_CERT_IN_CHAIN":
    case "DEPTH_ZERO_SELF_SIGNED_CERT":
    case "CERT_HAS_EXPIRED":
      return "tls-verification";
    case "ENOTFOUND":
    case "EAI_AGAIN":
    case "ECONNREFUSED":
    case "ECONNRESET":
    case "ETIMEDOUT":
    case "08001":
    case "08006":
      return "connection";
    case "57014":
      return "query-cancelled";
    default:
      return "unclassified";
  }
}
