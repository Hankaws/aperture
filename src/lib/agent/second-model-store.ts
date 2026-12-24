/**
 * Which second model a project has. Always read with its owner, and never from the
 * account: a project without one of its own has none. No `@/` imports: tests run this
 * against the real migrations.
 */
import { operatorCredentialFloor } from "../security/credential-floor.ts";
import type { SecondSource } from "./second-model.ts";

type Queryable = { query<T>(text: string, params?: unknown[]): Promise<T[]> };

/** As saved, for the settings page. Null when the project is not this owner's. */
export async function savedSecondModel(
  sql: Queryable,
  userId: string,
  projectId: string,
): Promise<{ source: SecondSource | null } | null> {
  const [row] = await sql.query<{ source: SecondSource | null }>(
    `select s.source from user_projects p
     left join project_second_models s on s.user_id=p.user_id and s.project_id=p.id
     where p.user_id=$1 and p.id=$2`,
    [userId, projectId],
  );
  return row ? { source: row.source } : null;
}

/** For a run: none while the project waits for its owner to confirm restored settings. */
export async function currentSecondModel(
  sql: Queryable,
  userId: string,
  projectId: string,
): Promise<SecondSource | null> {
  const [row] = await sql.query<{ source: SecondSource }>(
    `select source from project_second_models
     where user_id=$1 and project_id=$2 and not aperture_project_held($1,$2,$3::timestamptz)`,
    [userId, projectId, operatorCredentialFloor()],
  );
  return row?.source ?? null;
}

/** Saves the choice, or with null takes it away. False when the project is not this owner's. */
export async function saveSecondModel(
  sql: Queryable,
  userId: string,
  projectId: string,
  source: SecondSource | null,
): Promise<boolean> {
  const rows = await sql.query(
    source
      ? `insert into project_second_models (user_id, project_id, source)
         select user_id, id, $3 from user_projects where user_id=$1 and id=$2
         on conflict (user_id, project_id) do update set source=excluded.source, updated_at=now()
         returning project_id`
      : `with gone as (delete from project_second_models where user_id=$1 and project_id=$2)
         select id from user_projects where user_id=$1 and id=$2`,
    source ? [userId, projectId, source] : [userId, projectId],
  );
  return rows.length === 1;
}
