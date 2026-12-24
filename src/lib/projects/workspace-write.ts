import type { Sql } from "../db.ts";

/**
 * Saves a project's files on top of `baseRevision` and returns the new revision, or null when
 * the project is not at that revision (or not this owner's). One statement, so the project's
 * date cannot fail after its files were saved: the editor would be told that nothing was saved,
 * and its next save would look like a conflict with another device.
 */
export async function writeWorkspace(
  sql: Sql,
  save: { userId: string; projectId: string; files: string; baseRevision: number },
): Promise<number | null> {
  const saved = await sql<{ revision: string | number }>`
    with saved as (
      update project_workspaces w
      set files = ${save.files}::jsonb, revision = w.revision + 1, updated_at = now()
      from user_projects p
      where w.project_id = p.id and w.user_id = p.user_id
        and p.id = ${save.projectId} and p.user_id = ${save.userId}
        and w.revision = ${save.baseRevision}
      returning w.project_id, w.user_id, w.revision
    ), dated as (
      update user_projects p set updated_at = now()
      from saved where p.id = saved.project_id and p.user_id = saved.user_id
    )
    select revision from saved
  `;
  return saved[0] ? Number(saved[0].revision) : null;
}
