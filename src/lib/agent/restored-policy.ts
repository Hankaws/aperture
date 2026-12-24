/**
 * Projects from a recovered database are held until their owner confirms their
 * settings (migration 0048). While held, a project runs as Manual with every
 * capability off. No `@/` imports: tests run this against the real migrations.
 */
import { operatorCredentialFloor } from "../security/credential-floor.ts";
import { normalizeAutonomyMode, type AutonomyMode } from "./autonomy.ts";
import type { SecondSource } from "./second-model.ts";

type Queryable = { query<T>(text: string, params?: unknown[]): Promise<T[]> };

export const HELD_MESSAGE =
  "Aperture's database was restored from a backup. Confirm these settings under Settings → Agents before starting background work.";

/** Whether background work may start. Null when the project is not this owner's. */
export async function backgroundPolicy(
  sql: Queryable,
  userId: string,
  projectId: string | null,
): Promise<{ mode: AutonomyMode; allowBackgroundJobs: boolean; held: boolean } | null> {
  const [row] = await sql.query<{ mode: string; allowed: boolean; held: boolean }>(
    `select aperture_autonomy_mode($1,$2::text,$3::timestamptz) as mode,
       coalesce((select allow_background_jobs from project_execution_policies
         where user_id=$1 and project_id=$2::text),true) as allowed,
       case when $2::text is not null and aperture_project_held($1,$2::text,$3::timestamptz) then true
         when exists (select 1 from project_autonomy_policies where user_id=$1 and project_id=$2::text) then false
         else aperture_account_policy_held($1,$3::timestamptz) end as held
     where $2::text is null or exists (select 1 from user_projects where user_id=$1 and id=$2::text)`,
    [userId, projectId, operatorCredentialFloor()],
  );
  if (!row) return null;
  return {
    mode: normalizeAutonomyMode(row.mode),
    allowBackgroundJobs: row.allowed === true,
    held: row.held === true,
  };
}

export type HeldProject = {
  id: string;
  /** Sealed, as stored. */
  name: string;
  /** Null when the project follows the account default. */
  mode: AutonomyMode | null;
  allowScripts: boolean;
  allowExternalNetwork: boolean;
  allowMcp: boolean;
  allowBackgroundJobs: boolean;
  dailyTokens: number | null;
  dailyCents: number | null;
  seconds: number | null;
  parallelJobs: number | null;
  secondModel: SecondSource | null;
  /** Names exactly these settings: confirming any others is refused. */
  version: string;
};

export type HeldSettings = {
  account: { mode: AutonomyMode; version: string } | null;
  projects: HeldProject[];
};

// Defaults are filled in first, so a missing row and an explicit default agree.
const PROJECT_SETTINGS = `
  select p.user_id, p.id, p.name, p.updated_at, pp.mode,
    coalesce(ep.allow_scripts,true) as "allowScripts",
    coalesce(ep.allow_external_network,true) as "allowExternalNetwork",
    coalesce(ep.allow_mcp,true) as "allowMcp",
    coalesce(ep.allow_background_jobs,true) as "allowBackgroundJobs",
    b.daily_tokens as "dailyTokens", b.daily_cents as "dailyCents",
    b.seconds, b.parallel_jobs as "parallelJobs", sm.source as "secondModel",
    md5(row(pp.mode, coalesce(ep.allow_scripts,true), coalesce(ep.allow_external_network,true),
      coalesce(ep.allow_mcp,true), coalesce(ep.allow_background_jobs,true),
      b.daily_tokens, b.daily_cents, b.seconds, b.parallel_jobs, sm.source)::text) as version
  from user_projects p
  left join project_autonomy_policies pp on pp.user_id=p.user_id and pp.project_id=p.id
  left join project_execution_policies ep on ep.user_id=p.user_id and ep.project_id=p.id
  left join project_budgets b on b.user_id=p.user_id and b.project_id=p.id
  left join project_second_models sm on sm.user_id=p.user_id and sm.project_id=p.id
  where p.user_id=$1 and aperture_project_held(p.user_id,p.id,$2::timestamptz)`;

/** Everything this owner still has to confirm. Empty unless there was a recovery. */
export async function heldSettings(sql: Queryable, userId: string): Promise<HeldSettings> {
  const params = [userId, operatorCredentialFloor()];
  const [account] = await sql.query<{ mode: string }>(
    `select coalesce((select mode from user_autonomy_policies where user_id=$1),'supervised') as mode
     where aperture_account_policy_held($1,$2::timestamptz)`,
    params,
  );
  const projects = await sql.query<HeldProject>(
    `select id,name,mode,"allowScripts","allowExternalNetwork","allowMcp","allowBackgroundJobs",
       "dailyTokens","dailyCents",seconds,"parallelJobs","secondModel",version
     from (${PROJECT_SETTINGS}) held order by updated_at desc, id`,
    params,
  );
  const mode = normalizeAutonomyMode(account?.mode);
  return { account: account ? { mode, version: mode } : null, projects };
}

/**
 * Confirms the settings the owner was shown: a project's, or the account default
 * when `projectId` is null. False when they are not held, or not those any more.
 */
export async function confirmHeldSettings(
  sql: Queryable,
  userId: string,
  projectId: string | null,
  version: string,
): Promise<boolean> {
  const floor = operatorCredentialFloor();
  const rows =
    projectId === null
      ? await sql.query(
          `insert into user_autonomy_policies as u (user_id,mode,updated_at)
           select $1,$3,now() where aperture_account_policy_held($1,$2::timestamptz)
             and coalesce((select mode from user_autonomy_policies where user_id=$1),'supervised')=$3
           on conflict (user_id) do update set updated_at=now() where u.mode=excluded.mode
           returning user_id`,
          [userId, floor, version],
        )
      : await sql.query(
          `update user_projects p set policies_confirmed_at=now()
           from (${PROJECT_SETTINGS}) held
           where p.user_id=$1 and p.id=$3 and held.id=p.id and held.version=$4
           returning p.id`,
          [userId, floor, projectId, version],
        );
  return rows.length === 1;
}
