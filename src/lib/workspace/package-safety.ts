/**
 * The Safety row after new packages have been looked up on the npm registry.
 * Kept beside the row itself (`checks.ts`) so /check and Agent Check share it
 * without the registry module importing either file.
 */
import { safetyRow, type CheckRow } from "./checks.ts";
import {
  addedDependencies,
  formatNames,
  judgeAdded,
  npmrcFrom,
  registryFindings,
  type RegistryLookup,
} from "./package-registry.ts";
import type { SafetyFinding } from "./safety.ts";

type Edit = { path: string; newText: string; deleted?: boolean };

/** The Safety row after registry results, including a skip when a lookup failed and nothing else is wrong. */
export function safetyRowFromRegistry(safety: {
  findings: SafetyFinding[];
  confirmed: string[];
  couldntCheck: string[];
}): CheckRow {
  const row = safetyRow(safety.findings);
  if (row.status === "fail" || row.status === "warn") {
    if (safety.couldntCheck.length > 0) {
      const note = `couldn't check ${formatNames(safety.couldntCheck)} on the npm registry`;
      return { ...row, detail: `${row.detail} (${note})` };
    }
    return row;
  }
  if (safety.couldntCheck.length > 0)
    return {
      id: "safety",
      label: "Safety",
      status: "skip",
      detail: `Couldn't check ${formatNames(safety.couldntCheck)} on the npm registry.`,
    };
  if (safety.confirmed.length > 0)
    return {
      id: "safety",
      label: "Safety",
      status: "pass",
      detail: `No keys, no checks switched off, no CI changes. New packages exist on the npm registry: ${formatNames(safety.confirmed)}.`,
    };
  return row;
}

/** Rebuild the Safety row from the change, the original findings, and the lookups. */
export function applyLookupsToSafety(
  findings: SafetyFinding[],
  files: Record<string, string>,
  edits: Edit[],
  lookups: Map<string, RegistryLookup>,
  npmrc?: string,
  now?: Date,
): CheckRow {
  const added = addedDependencies(files, edits);
  const judged = judgeAdded(added, lookups, npmrc ?? npmrcFrom(files), now);
  return safetyRowFromRegistry(registryFindings(findings, judged));
}

/** Replace the Safety row in a check result when there are new packages to judge. */
export function replaceSafetyRow(rows: CheckRow[], next: CheckRow): CheckRow[] {
  return rows.map((row) => (row.id === "safety" ? next : row));
}
