/** Operator-only database clients. Never fall back to DATABASE_URL, never emit
 * connection strings, and keep readers database-enforced read-only. */
import {
  journalConnectionUrl,
  journalHead,
  ledgerId,
} from "../src/lib/account/deletion-journal.ts";
import { recoveryThreshold } from "../src/lib/account/deletion-recovery.ts";

function normalizedHost(url) {
  return url.hostname.toLowerCase().replace(/\.$/, "");
}
function endpoint(url) {
  return [normalizedHost(url), url.port || "5432", url.pathname].join(":");
}
export function readConfiguration(env) {
  const primary = journalConnectionUrl(env.APERTURE_RECOVERY_PRIMARY_READER_URL?.trim());
  const journal = journalConnectionUrl(env.APERTURE_DELETION_LEDGER_READER_URL?.trim());
  if (normalizedHost(primary) === normalizedHost(journal))
    throw new Error("Recovery journal and primary must use separate hosts.");
  return {
    primary,
    journal,
    id: ledgerId(env.APERTURE_DELETION_LEDGER_ID?.trim()),
    minimum: journalHead(env.APERTURE_DELETION_LEDGER_MIN_HEAD?.trim()).toString(),
    overdueSeconds: recoveryThreshold(env.APERTURE_DELETION_OVERDUE_SECONDS?.trim() ?? "300"),
  };
}

export function recoveryTarget(env) {
  const ownerId = env.APERTURE_RECOVERY_OWNER_ID;
  const operationId = env.APERTURE_RECOVERY_OPERATION_ID;
  if (
    !ownerId ||
    ownerId.length > 256 ||
    !operationId ||
    operationId.length > 128 ||
    ownerId === "dev-user" ||
    ownerId.startsWith("visitor:")
  )
    throw new Error("Exact recovery owner and claim required.");
  return { ownerId, operationId };
}
export function applyConfiguration(env, reads, args) {
  const target = recoveryTarget(env);
  if (!args.length) return { target, apply: false };
  if (
    args.length !== 2 ||
    args[0] !== "--apply" ||
    args[1] !== "--confirm-settled" ||
    env.APERTURE_RECOVERY_CONFIRM_OPERATION_ID !== target.operationId
  )
    throw new Error("Apply requires explicit confirmed exact claim and settled billing.");
  const primaryWriter = journalConnectionUrl(env.APERTURE_RECOVERY_PRIMARY_WRITER_URL?.trim());
  const journalWriter = journalConnectionUrl(env.APERTURE_DELETION_LEDGER_DATABASE_URL?.trim());
  if (
    endpoint(primaryWriter) !== endpoint(reads.primary) ||
    endpoint(journalWriter) !== endpoint(reads.journal)
  )
    throw new Error("Operator writer and reader endpoints must match their respective databases.");
  return { target, apply: true, primaryWriter, journalWriter };
}

export async function connection(url, readOnly) {
  const { Client } = await import("pg");
  const client = new Client({
    connectionString: url.href,
    ssl: { rejectUnauthorized: true },
    connectionTimeoutMillis: 5000,
    statement_timeout: 30000,
    query_timeout: 35000,
    ...(readOnly ? { options: "-c default_transaction_read_only=on" } : {}),
    application_name: "aperture-recovery-operator",
  });
  let disconnected = false;
  client.on("error", () => {
    disconnected = true;
  });
  const close = async () => {
    await client.end().catch(() => undefined);
  };
  try {
    await client.connect();
    if (readOnly) {
      const { rows } = await client.query("show transaction_read_only");
      if (rows[0]?.transaction_read_only !== "on")
        throw new Error("Recovery reader is not read-only.");
    }
    return {
      query: async (text, args) => {
        if (disconnected) throw new Error("Recovery database disconnected.");
        return (await client.query(text, args)).rows;
      },
      close,
    };
  } catch {
    await close();
    throw new Error("Recovery database connection unavailable.");
  }
}
