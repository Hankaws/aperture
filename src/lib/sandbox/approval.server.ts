import { createHash, randomUUID } from "node:crypto";
import type { Sql } from "@/lib/db";
import { sandboxAsk, scriptBody } from "./policy.ts";
import { workspaceFingerprint } from "./approval.ts";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Create a five-minute approval for the exact current workspace and network request. */
export async function issueSandboxApproval(
  sql: Sql,
  userId: string,
  files: Record<string, string>,
  script: string,
): Promise<{ approvalId: string } | { error: string }> {
  const body = scriptBody(files, script);
  const ask = sandboxAsk(files, script);
  if (!body || !ask) return { error: "This script does not need an external-network approval." };
  const id = randomUUID();
  const workspaceSha = await workspaceFingerprint(files);
  const hosts = [...ask.hosts].sort();
  // Each new approval also prunes expired rows so short-lived grants do not accumulate.
  await sql.query("delete from sandbox_execution_approvals where expires_at <= now()");
  await sql.query(
    `insert into sandbox_execution_approvals
      (id, user_id, script, script_sha256, workspace_sha256, hosts, expires_at)
     values ($1, $2, $3, $4, $5, $6::text[], now() + interval '5 minutes')`,
    [id, userId, script, sha256(body), workspaceSha, hosts],
  );
  return { approvalId: id };
}

/** Atomically consume an approval only when the exact script body, hosts and workspace still match. */
export async function consumeScopedSandboxApproval(
  sql: Sql,
  input: { approvalId: string; userId: string; files: Record<string, string>; script: string },
): Promise<boolean> {
  const body = scriptBody(input.files, input.script);
  const ask = sandboxAsk(input.files, input.script);
  if (!body || !ask) return false;
  const workspaceSha = await workspaceFingerprint(input.files);
  const hosts = [...ask.hosts].sort();
  const rows = await sql.query<{ id: string }>(
    `delete from sandbox_execution_approvals
     where id = $1 and user_id = $2 and script = $3
       and script_sha256 = $4 and workspace_sha256 = $5
       and hosts = $6::text[] and expires_at > now() and revoked_at is null
     returning id`,
    [input.approvalId, input.userId, input.script, sha256(body), workspaceSha, hosts],
  );
  return rows.length === 1;
}
