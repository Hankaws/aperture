import { isSecretPath, safeRelPath, sanitizeFileMap } from "../security/redact.ts";
import { sandboxAsk, scriptBody, isRunnable } from "./policy.ts";
import type { SandboxApproval, ProposedEdit } from "../workspace/types.ts";

/** Bound to the exact sanitized snapshot, not file order or a name supplied by a client. */
export async function workspaceFingerprint(files: Record<string, string>): Promise<string> {
  const ordered = Object.entries(files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const bytes = new TextEncoder().encode(JSON.stringify(ordered));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export const APPROVAL_EXPIRED = "Approval expired or no longer matches this script and workspace.";
export const APPROVAL_PATHS_LIMIT = 520;

export function validApprovalId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
  );
}

export function validApprovalProject(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && /^prj_[a-zA-Z0-9_-]{1,64}$/.test(value));
}

export function exactHosts(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
}

/** Never approve a truncated script. A card must describe the complete command. */
export async function sandboxApprovalFor(
  files: Record<string, string>,
  script: string,
  projectId: string | null,
): Promise<SandboxApproval | null> {
  const body = scriptBody(files, script);
  const ask = sandboxAsk(files, script);
  const workspacePaths = Object.keys(files).sort();
  if (
    !ask ||
    !body ||
    body.length > 500 ||
    script.length > 80 ||
    /\s/.test(script) ||
    !isRunnable(files, script) ||
    workspacePaths.length > APPROVAL_PATHS_LIMIT
  )
    return null;
  return { ...ask, projectId, workspaceHash: await workspaceFingerprint(files), workspacePaths };
}

export function parseSandboxApproval(value: unknown): SandboxApproval | undefined {
  if (!value || typeof value !== "object") return undefined;
  const row = value as Record<string, unknown>;
  if (
    typeof row.script !== "string" ||
    !row.script ||
    row.script.length > 80 ||
    /\s/.test(row.script) ||
    typeof row.body !== "string" ||
    !row.body ||
    row.body.length > 500 ||
    !validApprovalProject(row.projectId) ||
    typeof row.workspaceHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(row.workspaceHash) ||
    !Array.isArray(row.hosts) ||
    row.hosts.length === 0 ||
    row.hosts.length > 8 ||
    !row.hosts.every((h) => typeof h === "string" && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(h)) ||
    new Set(row.hosts).size !== row.hosts.length ||
    !Array.isArray(row.workspacePaths) ||
    row.workspacePaths.length === 0 ||
    row.workspacePaths.length > APPROVAL_PATHS_LIMIT ||
    !row.workspacePaths.every(
      (p) => typeof p === "string" && safeRelPath(p) === p && !isSecretPath(p),
    ) ||
    new Set(row.workspacePaths).size !== row.workspacePaths.length
  )
    return undefined;
  return {
    script: row.script,
    body: row.body,
    hosts: row.hosts,
    projectId: row.projectId,
    workspaceHash: row.workspaceHash,
    workspacePaths: row.workspacePaths,
  };
}

/** Reconstruct only the exact paths shown by the card. Extra paths will never
 * be authorized: the runner independently fingerprints the actual files. */
export async function approvalSnapshot(
  files: Record<string, string>,
  edits: readonly ProposedEdit[],
  card: SandboxApproval,
): Promise<Record<string, string> | null> {
  const raw = { ...files };
  for (const edit of edits) {
    if (edit.status !== "pending") continue;
    if (edit.deleted) delete raw[edit.path];
    else raw[edit.path] = edit.newText;
  }
  const clean = sanitizeFileMap(raw);
  const selected: Record<string, string> = Object.create(null);
  for (const path of card.workspacePaths) {
    if (!Object.hasOwn(clean, path)) return null;
    selected[path] = clean[path]!;
  }
  return (await workspaceFingerprint(selected)) === card.workspaceHash ? selected : null;
}

export type ApprovalRequest = { card: SandboxApproval; files: Record<string, string> };

export async function validateApprovalRequest(raw: unknown): Promise<ApprovalRequest | null> {
  if (!raw || typeof raw !== "object") return null;
  const { card: proposed, files } = raw as Record<string, unknown>;
  const card = parseSandboxApproval(proposed);
  if (!card || !files || typeof files !== "object" || Array.isArray(files)) return null;
  const entries = Object.entries(files);
  if (
    entries.length > APPROVAL_PATHS_LIMIT ||
    entries.some(([, value]) => typeof value !== "string")
  )
    return null;
  const clean = sanitizeFileMap(files as Record<string, string>);
  const actual = await sandboxApprovalFor(clean, card.script, card.projectId);
  if (
    !actual ||
    actual.body !== card.body ||
    actual.workspaceHash !== card.workspaceHash ||
    !exactHosts(actual.hosts, card.hosts) ||
    !exactHosts(actual.workspacePaths, card.workspacePaths)
  )
    return null;
  return { card: actual, files: clean };
}
