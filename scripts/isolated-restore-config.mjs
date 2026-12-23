import {
  journalConnectionUrl,
  journalHead,
  ledgerId,
} from "../src/lib/account/deletion-journal.ts";
import { validateRestoreIdentity } from "../src/lib/account/isolated-recovery.ts";

const host = (value) => {
  const normalized = typeof value === "string" ? value.toLowerCase().replace(/\.$/, "") : "";
  if (
    !normalized ||
    normalized.length > 253 ||
    normalized
      .split(".")
      .some((label) => !/^(?:[a-z0-9]|[a-z0-9][a-z0-9-]{0,61}[a-z0-9])$/.test(label))
  )
    throw new Error("Explicit DNS host names required for isolated recovery.");
  return normalized;
};

export function restoreConfiguration(env, args) {
  const primary = journalConnectionUrl(env.APERTURE_ISOLATED_RESTORE_DATABASE_URL?.trim());
  const journal = journalConnectionUrl(env.APERTURE_DELETION_LEDGER_READER_URL?.trim());
  const sourceHost = host(env.APERTURE_ISOLATED_RESTORE_SOURCE_HOST?.trim());
  if (new Set([host(primary.hostname), host(journal.hostname), sourceHost]).size !== 3)
    throw new Error("Source, restored target and independent journal hosts must be distinct.");
  const identity = validateRestoreIdentity({
    database: primary.pathname.slice(1),
    role: decodeURIComponent(primary.username),
    marker: ledgerId(env.APERTURE_ISOLATED_RESTORE_ID?.trim()),
  });
  const id = ledgerId(env.APERTURE_DELETION_LEDGER_ID?.trim());
  const exactHead = journalHead(env.APERTURE_RESTORE_EXACT_HEAD?.trim()).toString();
  let mode;
  if (!args.length) mode = "plan";
  else if (args.length === 1 && args[0] === "--verify") mode = "verify";
  else if (
    args.length === 2 &&
    args[0] === "--apply" &&
    args[1] === "--confirm-isolated-and-reviewed" &&
    env.APERTURE_RESTORE_CONFIRM_ID === identity.marker &&
    env.APERTURE_RESTORE_CONFIRM_HEAD === exactHead
  )
    mode = "apply";
  else throw new Error("Exact target, checkpoint and external review confirmation required.");
  const passwords = env.APERTURE_RESTORE_PASSWORDS?.trim() || undefined;
  if (passwords !== undefined && passwords !== "keep" && passwords !== "revoke")
    throw new Error("Restored password sign-ins are either kept or revoked.");
  return { primary, journal, identity, id, exactHead, mode, passwords };
}
