import { createHash } from "node:crypto";
import type { BillingOperation } from "../billing/operation-lock.ts";

export type JournalQuery = { query<T>(text: string, params?: unknown[]): Promise<T[]> };
export type JournalReceipt = { ledgerId: string; sequence: string; head: string };
export type DeletionJournal = {
  append: (ownerHash: string) => Promise<JournalReceipt>;
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DIGEST = /^[0-9a-f]{64}$/;
const MAX_BIGINT = 9223372036854775807n;

export function ledgerId(value: unknown): string {
  if (typeof value !== "string" || !UUID.test(value))
    throw new Error("Invalid deletion journal identity.");
  return value;
}
export function journalHead(value: unknown): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]{0,18})$/.test(value))
    throw new Error("Invalid deletion journal checkpoint.");
  const head = BigInt(value);
  if (head > MAX_BIGINT) throw new Error("Invalid deletion journal checkpoint.");
  return head;
}
export function ownerDigest(ownerId: string): string {
  return createHash("sha256").update(ownerId, "utf8").digest("hex");
}

/** Distinct database/TLS configuration; independent physical failure domain remains
 * a provisioning requirement (different DNS names do not prove independence). */
export function journalConnectionUrl(value: unknown): URL {
  let url: URL;
  try {
    if (typeof value !== "string") throw new Error();
    url = new URL(value);
  } catch {
    throw new Error("Deletion journal database is not configured.");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.password ||
    !/^\/[a-zA-Z0-9_-]+$/.test(url.pathname) ||
    url.hash ||
    url.searchParams.size !== 1 ||
    url.searchParams.get("sslmode") !== "verify-full"
  )
    throw new Error("Deletion journal requires a dedicated TLS-verified PostgreSQL connection.");
  return url;
}

/**
 * Grok's hosting takes no settings of ours, so it can never name a journal. Its
 * deployer writes GROK_PROJECT_ID. The deletion is then fenced in the primary
 * alone, so a restore of an older backup could bring a deleted account back.
 * Every other host still has to name one, and naming half of one is a mistake.
 */
export function deletesWithoutJournal(env: Record<string, string | undefined>): boolean {
  return Boolean(
    env.DATABASE_URL?.trim() &&
    env.GROK_PROJECT_ID?.trim() &&
    !env.APERTURE_DELETION_LEDGER_DATABASE_URL?.trim() &&
    !env.APERTURE_DELETION_LEDGER_ID?.trim(),
  );
}

export function writerConfiguration(env: Record<string, string | undefined>) {
  if (deletesWithoutJournal(env)) return null;
  const primary = env.DATABASE_URL?.trim();
  const configured = env.APERTURE_DELETION_LEDGER_DATABASE_URL?.trim();
  const expected = env.APERTURE_DELETION_LEDGER_ID?.trim();
  if (!primary) {
    if (configured || expected)
      throw new Error("Local preview cannot use an independent deletion journal.");
    return null;
  }
  const url = journalConnectionUrl(configured);
  const id = ledgerId(expected);
  let primaryHost: string;
  try {
    primaryHost = new URL(primary).hostname;
  } catch {
    throw new Error("Invalid primary database configuration.");
  }
  if (
    !primaryHost ||
    primaryHost.toLowerCase().replace(/\.$/, "") === url.hostname.toLowerCase().replace(/\.$/, "")
  )
    throw new Error("Deletion journal must not use the primary database host.");
  return { url, ledgerId: id };
}

export function remoteDeletionJournal(sql: JournalQuery, expectedId: string, minimum: bigint) {
  const id = ledgerId(expectedId);
  return {
    async probe() {
      const [row] = await sql.query<{ head: string }>(
        "select aperture_deletion_journal.probe($1::uuid) as head",
        [id],
      );
      const head = journalHead(row?.head);
      if (head < minimum) throw new Error("Deletion journal checkpoint regressed.");
      return head;
    },
    async append(hash: string): Promise<JournalReceipt> {
      if (!DIGEST.test(hash)) throw new Error("Invalid deletion journal digest.");
      const [row] = await sql.query<{ sequence: string; head: string }>(
        "select * from aperture_deletion_journal.append_authorization($1::uuid,decode($2,'hex'))",
        [id, hash],
      );
      const seq = journalHead(row?.sequence);
      const head = journalHead(row?.head);
      if (seq <= 0n || head < seq || head < minimum)
        throw new Error("Invalid or regressed journal acknowledgment.");
      return { ledgerId: id, sequence: seq.toString(), head: head.toString() };
    },
  };
}
/** For the local preview, and for a host that can have no journal. */
export const previewDeletionJournal: DeletionJournal = {
  async append() {
    return { ledgerId: "local-preview", sequence: "0", head: "0" };
  },
};

/** Call ONLY after ownership, billing claim and payment settlement are confirmed.
 * No automatic retry after a possible local fence or remote append. A recovery
 * operator can inspect the exact retained claim/fence and append idempotently.
 */
export async function journaledAccountDeletion(
  primary: JournalQuery,
  journal: DeletionJournal,
  ownerId: string,
  operation: BillingOperation,
  cancelLocal: (ids: string[]) => Promise<void>,
): Promise<void> {
  operation.uncertain(); // Preserve claim even if the prepare response was lost.
  const jobs = await primary.query<{ job_id: string }>(
    "select * from aperture_prepare_claimed_account_deletion($1,$2)",
    [ownerId, operation.id],
  );
  await cancelLocal(jobs.map((row) => row.job_id));
  const receipt = await journal.append(ownerDigest(ownerId));
  await primary.query(
    "select * from aperture_complete_journaled_account_deletion($1,$2,$3,$4::bigint,$5::bigint)",
    [ownerId, operation.id, receipt.ledgerId, receipt.sequence, receipt.head],
  );
  operation.resolved(); // Purged settings row no longer exists.
}

/**
 * Operator-only read surface. Pin a verified independent minimum checkpoint,
 * then read the append-only prefix in bounded pages. Missing records, wrong
 * identity, repeated hashes or a stale journal fail closed. This cannot prove
 * the supplied minimum is the latest external checkpoint.
 */
export async function readDeletionJournalSnapshot(
  sql: JournalQuery,
  expectedId: string,
  minimumHead: string,
) {
  const id = ledgerId(expectedId);
  const minimum = journalHead(minimumHead);
  const [state] = await sql.query<{ ledger_id: string; head: string }>(
    "select ledger_id::text,last_sequence::text as head from aperture_deletion_journal.state where singleton",
  );
  if (state?.ledger_id !== id) throw new Error("Deletion journal identity mismatch.");
  const head = journalHead(state.head);
  if (head < minimum) throw new Error("Deletion journal checkpoint regressed.");
  if (head > 1000000n)
    throw new Error(
      "Deletion journal exceeds bounded snapshot export; use reviewed streaming recovery.",
    );
  const hashes = new Set<string>();
  let cursor = 0n;
  while (cursor < head) {
    const rows = await sql.query<{ sequence: string; hash: string }>(
      "select sequence::text,encode(owner_hash,'hex') as hash from aperture_deletion_journal.authorizations where sequence>$1::bigint and sequence<=$2::bigint order by sequence limit 500",
      [cursor.toString(), head.toString()],
    );
    if (!rows.length) throw new Error("Deletion journal has a missing sequence.");
    for (const row of rows) {
      cursor += 1n;
      if (
        journalHead(row.sequence) !== cursor ||
        cursor > head ||
        !DIGEST.test(row.hash) ||
        hashes.has(row.hash)
      )
        throw new Error("Deletion journal is incomplete or inconsistent.");
      hashes.add(row.hash);
    }
  }
  return { ledgerId: id, head: head.toString(), hashes: [...hashes] };
}
