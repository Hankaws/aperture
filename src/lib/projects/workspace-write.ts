import type { Sql } from "../db.ts";
import { MAX_ACCOUNT_BYTES, MAX_PROJECTS } from "./limits.ts";

/** Makes an empty project, or returns null when its owner has `max` already. */
export async function addProject<Row>(
  sql: Sql,
  project: { id: string; userId: string; name: string },
  max = MAX_PROJECTS,
): Promise<Row | null> {
  const rows = await sql<Row>`
    with added as (
      insert into user_projects (id, user_id, name)
      select ${project.id}::text, ${project.userId}::text, ${project.name}::text
      where (select count(*) from user_projects where user_id = ${project.userId}) < ${max}
      returning id, user_id, name, created_at, updated_at
    ), workspace as (
      insert into project_workspaces (project_id, user_id, files, revision)
      select id, user_id, '{}'::jsonb, 1 from added
      returning project_id
    )
    select added.id, added.name, added.created_at, added.updated_at
    from added join workspace on workspace.project_id = added.id
  `;
  return rows[0] ?? null;
}

/**
 * Saves a project's files on top of `baseRevision` and returns the new revision, or null when
 * the project is not at that revision (or not this owner's), or when it is and the owner's
 * projects together would pass `maxBytes`. A save that makes a project no bigger is always
 * taken. One statement, so the project's date cannot fail after its files were saved: the
 * editor would be told that nothing was saved, and its next save would look like a conflict
 * with another device.
 */
export async function writeWorkspace(
  sql: Sql,
  save: { userId: string; projectId: string; files: string; baseRevision: number },
  maxBytes = MAX_ACCOUNT_BYTES,
): Promise<number | null> {
  // Sealed text is base64, which the database cannot pack: a byte a character, as it is kept.
  const bytes = save.files.length;
  const saved = await sql<{ revision: string | number }>`
    with others as (
      select coalesce(sum(pg_column_size(w.files)), 0) as bytes
      from user_projects p
      join project_workspaces w on w.project_id = p.id and w.user_id = p.user_id
      where p.user_id = ${save.userId} and p.id <> ${save.projectId}
    ), saved as (
      update project_workspaces w
      set files = ${save.files}::jsonb, revision = w.revision + 1, updated_at = now()
      from user_projects p, others
      where w.project_id = p.id and w.user_id = p.user_id
        and p.id = ${save.projectId} and p.user_id = ${save.userId}
        and w.revision = ${save.baseRevision}
        and (others.bytes + ${bytes}::bigint <= ${maxBytes}::bigint
          or ${bytes}::bigint <= pg_column_size(w.files))
      returning w.project_id, w.user_id, w.revision
    ), dated as (
      update user_projects p set updated_at = now()
      from saved where p.id = saved.project_id and p.user_id = saved.user_id
    )
    select revision from saved
  `;
  return saved[0] ? Number(saved[0].revision) : null;
}
