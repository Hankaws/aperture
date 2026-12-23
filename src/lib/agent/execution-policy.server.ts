import {
  DEFAULT_PROJECT_EXECUTION_POLICY,
  HELD_EXECUTION_POLICY,
  normalizeExecutionPolicy,
  type ProjectExecutionPolicy,
} from "./execution-policy";
import { operatorCredentialFloor } from "@/lib/security/credential-floor";

/** Resolve a project's capabilities on the server for every execution entry point. */
export async function loadProjectExecutionPolicy(
  userId: string | undefined,
  projectId: string | null | undefined,
): Promise<ProjectExecutionPolicy> {
  if (!userId || !projectId) return { ...DEFAULT_PROJECT_EXECUTION_POLICY };
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const rows = await sql<{
    id: string;
    allow_scripts: boolean | null;
    allow_external_network: boolean | null;
    allow_mcp: boolean | null;
    allow_background_jobs: boolean | null;
    held: boolean;
  }>`
    select p.id,
           aperture_project_held(p.user_id, p.id, ${operatorCredentialFloor()}::timestamptz) as held,
           ep.allow_scripts,
           ep.allow_external_network,
           ep.allow_mcp,
           ep.allow_background_jobs
    from user_projects p
    left join project_execution_policies ep
      on ep.user_id = p.user_id and ep.project_id = p.id
    where p.id = ${projectId} and p.user_id = ${userId}
  `;
  const row = rows[0];
  if (!row) throw new Error("Project not found.");
  // From a restored snapshot, and its owner has not confirmed these settings.
  if (row.held) return { ...HELD_EXECUTION_POLICY };
  return row.allow_scripts === null &&
    row.allow_external_network === null &&
    row.allow_mcp === null &&
    row.allow_background_jobs === null
    ? { ...DEFAULT_PROJECT_EXECUTION_POLICY }
    : normalizeExecutionPolicy({
        allowScripts: row.allow_scripts,
        allowExternalNetwork: row.allow_external_network,
        allowMcp: row.allow_mcp,
        allowBackgroundJobs: row.allow_background_jobs,
      });
}
