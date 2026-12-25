import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { openText, sealFiles, sealText } from "@/lib/security/at-rest";
import {
  heldSettingsConfirmInput,
  projectAutonomyInput,
  projectCreateInput,
  projectBudgetInput,
  projectExecutionPolicyInput,
  projectIdInput,
  projectRenameInput,
  projectSecondModelInput,
  projectWorkspaceSaveInput,
} from "@/lib/security/inputs";
import { overLimit } from "@/lib/security/rate-limit";
import { checkSyncLimits, withoutSecrets } from "@/lib/workspace/sync";
import { normalizeAutonomyMode } from "@/lib/agent/autonomy";
import { confirmHeldSettings, heldSettings, type HeldSettings } from "@/lib/agent/restored-policy";
import { savedSecondModel, saveSecondModel } from "@/lib/agent/second-model-store";
import { operatorCredentialFloor } from "@/lib/security/credential-floor";
import { NO_SPACE, PROJECT_GONE, TOO_MANY_PROJECTS } from "./limits";
import { cleanProjectName } from "./registry";
import { readSavedFiles } from "./workspace-content";
import { addProject, writeWorkspace } from "./workspace-write";
import type {
  ProjectAutonomyResult,
  ProjectExecutionPolicyEvent,
  ProjectSummary,
  ProjectWorkspace,
  ProjectWorkspaceSaveResult,
  SavedProject,
} from "./types";

type ProjectRow = {
  id: string;
  name: string;
  created_at: unknown;
  updated_at: unknown;
};

type WorkspaceRow = ProjectRow & {
  files: unknown;
  revision: string | number;
};

function iso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

function summary(row: ProjectRow): ProjectSummary {
  return {
    id: row.id,
    name: openText(row.name),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function snapshot(row: WorkspaceRow): ProjectWorkspace {
  const project = summary(row);
  const files = readSavedFiles(project.name, row.files);
  return {
    project,
    files,
    revision: Number(row.revision),
  };
}

async function ownedWorkspace(userId: string, projectId: string): Promise<WorkspaceRow | null> {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const rows = await sql<WorkspaceRow>`
    select p.id, p.name, p.created_at, p.updated_at, w.files, w.revision
    from user_projects p
    join project_workspaces w on w.project_id = p.id and w.user_id = p.user_id
    where p.user_id = ${userId} and p.id = ${projectId}
  `;
  return rows[0] ?? null;
}

/** Project names are normalized server-side even though the endpoint validates their shape. */
export const listProjects = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<ProjectSummary[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<ProjectRow>`
      select id, name, created_at, updated_at
      from user_projects where user_id = ${context.userId}
      order by updated_at desc, created_at asc
    `;
    // The editor asks for this list whenever it opens, so on any day that somebody is here.
    const { keepAlive } = await import("@/lib/jobs/keep-alive.server");
    const { removeExpired } = await import("@/lib/housekeeping");
    keepAlive(removeExpired((text, params) => sql.query(text, params)));
    return rows.map(summary);
  });

/** The same with the room each one takes, for Settings, where a person deletes them. */
export const listSavedProjects = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<SavedProject[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<ProjectRow & { bytes: string | number }>`
      select p.id, p.name, p.created_at, p.updated_at,
             coalesce(pg_column_size(w.files), 0) as bytes
      from user_projects p
      left join project_workspaces w on w.project_id = p.id and w.user_id = p.user_id
      where p.user_id = ${context.userId}
      order by p.updated_at desc, p.created_at asc
    `;
    return rows.map((row) => ({ ...summary(row), bytes: Number(row.bytes) }));
  });

export const createProject = createServerFn({ method: "POST" })
  .validator(projectCreateInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<ProjectSummary> => {
    const busy = await overLimit("save", context.userId);
    if (busy) throw new Error(busy);
    const name = cleanProjectName(data.name);
    if (!name) throw new Error("Enter a project name.");
    const { getSql } = await import("@/lib/db");
    const added = await addProject<ProjectRow>(await getSql(), {
      id: `prj_${crypto.randomUUID()}`,
      userId: context.userId,
      name: sealText(name),
    });
    if (!added) throw new Error(TOO_MANY_PROJECTS);
    return summary(added);
  });

export const renameProject = createServerFn({ method: "POST" })
  .validator(projectRenameInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<ProjectSummary | null> => {
    const name = cleanProjectName(data.name);
    if (!name) throw new Error("Enter a project name.");
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<ProjectRow>`
      update user_projects
      set name = ${sealText(name)}, updated_at = now()
      where id = ${data.projectId} and user_id = ${context.userId}
      returning id, name, created_at, updated_at
    `;
    return rows[0] ? summary(rows[0]) : null;
  });

export const deleteProject = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<boolean> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const active = await sql<{ id: string }>`
      update user_jobs
      set status = 'stopped',
          error = ${sealText("Stopped because its project was deleted.")},
          finished_at = now()
      where user_id = ${context.userId} and project_id = ${data.projectId}
        and status in ('queued', 'running')
      returning id
    `;
    if (active.length) {
      const { abortJob } = await import("@/lib/jobs/runner.server");
      for (const job of active) abortJob(job.id);
    }
    const removed = await sql<{ id: string }>`
      delete from user_projects
      where id = ${data.projectId} and user_id = ${context.userId}
      returning id
    `;
    return Boolean(removed[0]);
  });

export const loadProjectWorkspace = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<ProjectWorkspace | null> => {
    const busy = await overLimit("open", context.userId);
    if (busy) throw new Error(busy);
    const row = await ownedWorkspace(context.userId, data.projectId);
    return row ? snapshot(row) : null;
  });

export const saveProjectWorkspace = createServerFn({ method: "POST" })
  .validator(projectWorkspaceSaveInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<ProjectWorkspaceSaveResult> => {
    const busy = await overLimit("save", context.userId);
    if (busy) return { ok: false, error: busy };
    const tooBig = checkSyncLimits(data.files);
    if (tooBig) return tooBig;
    const files = withoutSecrets(data.files);
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const revision = await writeWorkspace(sql, {
      userId: context.userId,
      projectId: data.projectId,
      files: sealFiles(files),
      baseRevision: data.baseRevision,
    });
    if (revision !== null) return { ok: true, revision };
    const current = await ownedWorkspace(context.userId, data.projectId);
    if (!current) return { ok: false, error: PROJECT_GONE };
    // Still at the revision this save was for: nobody else saved, the account has no room.
    if (Number(current.revision) === data.baseRevision) return { ok: false, error: NO_SPACE };
    return { ok: false, conflict: true, workspace: snapshot(current) };
  });

async function readHeldSettings(userId: string): Promise<HeldSettings> {
  const { getSql } = await import("@/lib/db");
  const held = await heldSettings(await getSql(), userId);
  return { ...held, projects: held.projects.map((p) => ({ ...p, name: openText(p.name) })) };
}

/** Settings restored from a backup that this owner has not confirmed yet. */
export const listHeldSettings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<HeldSettings> => readHeldSettings(context.userId));

/** Confirms exactly the settings shown, and returns what is still left to confirm. */
export const confirmRestoredSettings = createServerFn({ method: "POST" })
  .validator(heldSettingsConfirmInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ confirmed: boolean; left: HeldSettings }> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const confirmed = await confirmHeldSettings(sql, context.userId, data.projectId, data.version);
    return { confirmed, left: await readHeldSettings(context.userId) };
  });

/** Project capabilities are independent from the autonomy mode. */
export const getProjectExecutionPolicy = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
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
      select p.id, ep.allow_scripts, ep.allow_external_network,
             ep.allow_mcp, ep.allow_background_jobs,
             aperture_project_held(p.user_id, p.id, ${operatorCredentialFloor()}::timestamptz) as held
      from user_projects p
      left join project_execution_policies ep
        on ep.user_id = p.user_id and ep.project_id = p.id
      where p.id = ${data.projectId} and p.user_id = ${context.userId}
    `;
    const row = rows[0];
    if (!row) return null;
    return {
      projectId: row.id,
      allowScripts: row.allow_scripts ?? true,
      allowExternalNetwork: row.allow_external_network ?? true,
      allowMcp: row.allow_mcp ?? true,
      allowBackgroundJobs: row.allow_background_jobs ?? true,
      // The saved settings, for the settings page. Held, none of them apply yet.
      held: row.held,
    };
  });

export const setProjectExecutionPolicy = createServerFn({ method: "POST" })
  .validator(projectExecutionPolicyInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    // Each change is a line in the project's policy history.
    const busy = await overLimit("save", context.userId);
    if (busy) return { ok: false as const, error: busy };
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{ project_id: string; changed: boolean }>`
      with owned as (
        select p.user_id, p.id
        from user_projects p
        where p.id = ${data.projectId} and p.user_id = ${context.userId}
      ), saved as (
        insert into project_execution_policies (
          user_id, project_id, allow_scripts, allow_external_network,
          allow_mcp, allow_background_jobs, updated_at
        )
        select p.user_id, p.id, ${data.allowScripts}, ${data.allowExternalNetwork},
               ${data.allowMcp}, ${data.allowBackgroundJobs}, now()
        from owned p
        on conflict (user_id, project_id) do update
          set allow_scripts = excluded.allow_scripts,
              allow_external_network = excluded.allow_external_network,
              allow_mcp = excluded.allow_mcp,
              allow_background_jobs = excluded.allow_background_jobs,
              updated_at = now()
          where (project_execution_policies.allow_scripts,
                 project_execution_policies.allow_external_network,
                 project_execution_policies.allow_mcp,
                 project_execution_policies.allow_background_jobs)
            is distinct from
                (excluded.allow_scripts, excluded.allow_external_network,
                 excluded.allow_mcp, excluded.allow_background_jobs)
        returning user_id, project_id, allow_scripts, allow_external_network,
                  allow_mcp, allow_background_jobs
      ), logged as (
        insert into project_execution_policy_events (
          user_id, project_id, allow_scripts, allow_external_network,
          allow_mcp, allow_background_jobs
        )
        select user_id, project_id, allow_scripts, allow_external_network,
               allow_mcp, allow_background_jobs
        from saved
        returning id
      )
      select owned.id as project_id, exists(select 1 from saved) as changed
      from owned
    `;
    return rows[0]
      ? { ok: true as const, changed: rows[0].changed }
      : { ok: false as const, error: "Project not found." };
  });

/** Latest policy snapshots are private to the owning account and project. */
export const listProjectExecutionPolicyEvents = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<ProjectExecutionPolicyEvent[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{
      id: string | number;
      project_id: string;
      allow_scripts: boolean;
      allow_external_network: boolean;
      allow_mcp: boolean;
      allow_background_jobs: boolean;
      created_at: unknown;
    }>`
      select e.id, e.project_id, e.allow_scripts, e.allow_external_network,
             e.allow_mcp, e.allow_background_jobs, e.created_at
      from project_execution_policy_events e
      join user_projects p on p.id = e.project_id and p.user_id = e.user_id
      where e.user_id = ${context.userId} and e.project_id = ${data.projectId}
      order by e.id desc
      limit 50
    `;
    return rows.map((row) => ({
      id: String(row.id),
      projectId: row.project_id,
      allowScripts: row.allow_scripts,
      allowExternalNetwork: row.allow_external_network,
      allowMcp: row.allow_mcp,
      allowBackgroundJobs: row.allow_background_jobs,
      createdAt: iso(row.created_at),
    }));
  });

async function readAutonomy(
  userId: string,
  projectId: string,
): Promise<ProjectAutonomyResult | null> {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const floor = operatorCredentialFloor();
  const [row] = await sql<{ mode: string; project_mode: string | null; held: boolean }>`
    select aperture_autonomy_mode(p.user_id, p.id, ${floor}::timestamptz) as mode,
           pp.mode as project_mode,
           aperture_project_held(p.user_id, p.id, ${floor}::timestamptz)
             or (pp.mode is null
               and aperture_account_policy_held(p.user_id, ${floor}::timestamptz)) as held
    from user_projects p
    left join project_autonomy_policies pp
      on pp.project_id = p.id and pp.user_id = p.user_id
    where p.id = ${projectId} and p.user_id = ${userId}
  `;
  if (!row) return null;
  return {
    mode: normalizeAutonomyMode(row.mode),
    projectMode: row.project_mode ? normalizeAutonomyMode(row.project_mode) : null,
    held: row.held,
  };
}

/** A project override wins; otherwise inherit the account-wide default. */
export const getProjectAutonomyMode = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(({ context, data }) => readAutonomy(context.userId, data.projectId));

export const setProjectAutonomyMode = createServerFn({ method: "POST" })
  .validator(projectAutonomyInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    await sql`
      insert into project_autonomy_policies (user_id, project_id, mode, updated_at)
      select p.user_id, p.id, ${data.mode}, now()
      from user_projects p
      where p.id = ${data.projectId} and p.user_id = ${context.userId}
      on conflict (user_id, project_id) do update
        set mode = excluded.mode, updated_at = now()
    `;
    return readAutonomy(context.userId, data.projectId);
  });

export const clearProjectAutonomyOverride = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    await sql`
      delete from project_autonomy_policies pp
      using user_projects p
      where pp.project_id = p.id and pp.user_id = p.user_id
        and p.id = ${data.projectId} and p.user_id = ${context.userId}
    `;
    return readAutonomy(context.userId, data.projectId);
  });

export const getProjectSecondModel = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const saved = await savedSecondModel(await getSql(), context.userId, data.projectId);
    if (!saved) throw new Error("Project not found.");
    return saved;
  });

export const setProjectSecondModel = createServerFn({ method: "POST" })
  .validator(projectSecondModelInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    if (!(await saveSecondModel(await getSql(), context.userId, data.projectId, data.source)))
      throw new Error("Project not found.");
    return { ok: true };
  });

export const getProjectBudget = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const [row] = await sql<{
      daily_tokens: number | null;
      daily_cents: number | null;
      seconds: number | null;
      parallel_jobs: number | null;
      tokens: string;
      cents: string;
      running: string;
    }>`
 select b.daily_tokens,b.daily_cents,b.seconds,b.parallel_jobs,
 (case when b.usage_day=(now() at time zone 'UTC')::date then b.used_tokens else 0 end)::text as tokens,
 (case when b.usage_day=(now() at time zone 'UTC')::date then b.used_cents else 0 end)::text as cents,
 (select count(*) from user_jobs j where j.user_id=p.user_id and j.project_id=p.id and j.status='running')::text as running
 from user_projects p left join project_budgets b on b.user_id=p.user_id and b.project_id=p.id
 where p.id=${data.projectId} and p.user_id=${context.userId}`;
    if (!row) throw new Error("Project not found.");
    return row;
  });

export const saveProjectBudget = createServerFn({ method: "POST" })
  .validator(projectBudgetInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows =
      await sql`insert into project_budgets(user_id,project_id,daily_tokens,daily_cents,seconds,parallel_jobs)
 select user_id,id,${data.daily_tokens},${data.daily_cents},${data.seconds},${data.parallel_jobs}
 from user_projects where user_id=${context.userId} and id=${data.projectId}
 on conflict(user_id,project_id) do update set daily_tokens=excluded.daily_tokens,daily_cents=excluded.daily_cents,
 seconds=excluded.seconds,parallel_jobs=excluded.parallel_jobs returning project_id`;
    if (!rows.length) throw new Error("Project not found.");
    return { ok: true };
  });
