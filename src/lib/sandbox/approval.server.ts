import { createHash, randomUUID } from "node:crypto";
import type { Sql } from "@/lib/db";
import { sandboxApprovalFor, validApprovalId, validApprovalProject } from "./approval.ts";
import { scriptBody } from "./policy.ts";
import { operatorCredentialFloor } from "../security/credential-floor.ts";
import { sanitizeFileMap } from "../security/redact.ts";

function sha256(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Both admission statements check current owner/project capability policy.
 * NULL means an unassigned workspace, not any project belonging to this user. */
const projectPermits = `($3::text is null or exists (
  select 1 from user_projects p
  left join project_execution_policies ep on ep.user_id=p.user_id and ep.project_id=p.id
  where p.user_id=$2 and p.id=$3
    and coalesce(ep.allow_scripts,true) and coalesce(ep.allow_external_network,true)
    and not aperture_project_held(p.user_id,p.id,$8::timestamptz)
))`;

type Scope = {
  userId: string;
  projectId: string | null;
  files: Record<string, string>;
  script: string;
};

export async function issueSandboxApproval(
  sql: Sql,
  input: Scope,
): Promise<{ approvalId: string } | { error: string }> {
  if (!validApprovalProject(input.projectId)) return { error: "Invalid project." };
  const files = sanitizeFileMap(input.files);
  const ask = await sandboxApprovalFor(files, input.script, input.projectId);
  if (!ask)
    return { error: "This script cannot be approved as shown. Review its command and hosts." };
  const id = randomUUID();
  await sql.query("delete from sandbox_execution_approvals where expires_at <= now()");
  const rows = await sql.query<{ id: string }>(
    `
    insert into sandbox_execution_approvals
      (id,user_id,project_id,script,script_sha256,workspace_sha256,hosts,expires_at)
    select $1,$2,$3,$4,$5,$6,$7::text[],now()+interval '5 minutes'
    where ${projectPermits}
    returning id`,
    [
      id,
      input.userId,
      input.projectId,
      input.script,
      sha256(ask.body),
      ask.workspaceHash,
      [...ask.hosts].sort(),
      operatorCredentialFloor(),
    ],
  );
  return rows.length === 1
    ? { approvalId: id }
    : { error: "Project unavailable or its execution policy blocks this approval." };
}

/** A single DELETE with all binding and policy predicates. No select-then-delete
 * race; wrong owner/project, changed files, revoked/expired/replayed tokens fail. */
export async function consumeScopedSandboxApproval(
  sql: Sql,
  input: Scope & { approvalId: string },
): Promise<boolean> {
  if (!validApprovalId(input.approvalId) || !validApprovalProject(input.projectId)) return false;
  const files = sanitizeFileMap(input.files);
  const ask = await sandboxApprovalFor(files, input.script, input.projectId);
  const body = scriptBody(files, input.script);
  if (!ask || !body) return false;
  const rows = await sql.query<{ id: string }>(
    `
    delete from sandbox_execution_approvals
    where id=$1 and user_id=$2 and project_id is not distinct from $3::text
      and script=$4 and script_sha256=$5 and workspace_sha256=$6 and hosts=$7::text[]
      and expires_at>now() and revoked_at is null
      and aperture_credential_current(created_at,$8::timestamptz) and ${projectPermits}
    returning id`,
    [
      input.approvalId,
      input.userId,
      input.projectId,
      input.script,
      sha256(body),
      ask.workspaceHash,
      [...ask.hosts].sort(),
      operatorCredentialFloor(),
    ],
  );
  return rows.length === 1;
}
