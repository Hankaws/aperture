import { createServerFn } from "@tanstack/react-start";
import type { AgentInput } from "@/lib/agent/types";
import { authMiddleware } from "@/lib/auth/middleware";
import { builtinById, isBuiltinAgentId } from "@/lib/acp/kinds";
import type { JobRecord } from "./types";
import { JOB_KEEP_COUNT, pruneFinishedJobs } from "./retention";
import { insertQueuedJob } from "./slots";
import { agentInput, autonomyModeInput, idInput, jobListInput } from "@/lib/security/inputs";
import { openText, sealText } from "@/lib/security/at-rest";
import { canStartBackgroundRun, normalizeAutonomyMode } from "@/lib/agent/autonomy";
import type { AutonomyMode } from "@/lib/agent/autonomy";

function asIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

type AutonomyModeResult = { mode: AutonomyMode };

type JobRow = {
  id: string;
  project_id: string | null;
  kind: string;
  agent_id: string | null;
  instruction: string;
  status: string;
  result_text: string | null;
  result_edits: string | null;
  error: string | null;
  created_at: unknown;
  finished_at: unknown;
  agent_name?: string | null;
};

function toRecord(row: JobRow, agentName: string | null = null): JobRecord {
  let edits: JobRecord["edits"] = null;
  if (row.result_edits) {
    try {
      edits = JSON.parse(openText(row.result_edits)) as NonNullable<JobRecord["edits"]>;
    } catch {
      edits = null;
    }
  }
  const builtin = row.agent_id ? builtinById(row.agent_id) : null;
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind === "acp" ? "acp" : "composer",
    agentId: row.agent_id,
    agentName: agentName ?? row.agent_name ?? builtin?.name ?? null,
    instruction: openText(row.instruction),
    status: (["queued", "running", "done", "failed", "stopped"] as const).includes(
      row.status as JobRecord["status"],
    )
      ? (row.status as JobRecord["status"])
      : "failed",
    text: row.result_text == null ? null : openText(row.result_text),
    edits,
    error: row.error == null ? null : openText(row.error),
    createdAt: asIso(row.created_at),
    finishedAt: row.finished_at ? asIso(row.finished_at) : null,
  };
}

/**
 * Past this, a running job is no longer active: the function that ran it hit
 * its time limit or was stopped. Queued jobs with encrypted payloads remain
 * eligible for recovery; legacy queued rows without payloads become stale.
 */
export const JOB_STALE_MINUTES = 15;

export const STALE_JOB_ERROR =
  "Stopped: the server ended this job before it finished. Start it again.";

/** Marks this account's abandoned jobs as failed, so they neither spin forever nor hold a queue slot. */
async function failStaleJobs(userId: string) {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  await sql`
    update user_jobs
    set status = 'failed', error = ${sealText(STALE_JOB_ERROR)}, finished_at = now()
    where user_id = ${userId}
      and (status = 'running' or (status = 'queued' and payload is null))
      and created_at < now() - make_interval(mins => ${JOB_STALE_MINUTES})
  `;
}

async function loadJobs(userId: string, projectId: string | null): Promise<JobRecord[]> {
  await failStaleJobs(userId);
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  // Finished jobs are kept for 30 days and only the newest 30: their replies hold the person's code.
  await pruneFinishedJobs((text, params) => sql.query(text, params), userId, projectId);
  const rows = await sql<JobRow>`
    select j.id, j.project_id, j.kind, j.agent_id, j.instruction, j.status, j.result_text, j.result_edits,
           j.error, j.created_at, j.finished_at, a.name as agent_name
    from user_jobs j
    left join user_agents a on a.id = j.agent_id
    where j.user_id = ${userId}
      and j.project_id is not distinct from ${projectId}
    order by j.created_at desc
    limit ${JOB_KEEP_COUNT}
  `;
  return rows.map((row) => toRecord(row, row.agent_name ?? null));
}

async function planOf(userId: string) {
  const { planFor } = await import("@/lib/billing/plan.server");
  return planFor(userId);
}

export const listJobs = createServerFn({ method: "POST" })
  .validator(jobListInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobRecord[]> => {
    await failStaleJobs(context.userId);
    const { resumeQueuedJobs } = await import("./runner.server");
    await resumeQueuedJobs(context.userId, data.projectId);
    return loadJobs(context.userId, data.projectId);
  });

export const startJob = createServerFn({ method: "POST" })
  .validator(agentInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobRecord> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const projectId = data.projectId ?? null;
    const policyRows = projectId
      ? await sql<{ mode: string }>`
          select coalesce(pp.mode, up.mode, 'supervised') as mode
          from user_projects p
          left join project_autonomy_policies pp
            on pp.user_id = p.user_id and pp.project_id = p.id
          left join user_autonomy_policies up on up.user_id = p.user_id
          where p.id = ${projectId} and p.user_id = ${context.userId}
        `
      : await sql<{ mode: string }>`
          select mode from user_autonomy_policies where user_id = ${context.userId}
        `;
    if (projectId && !policyRows[0]) throw new Error("Project not found.");
    const autonomyMode = normalizeAutonomyMode(policyRows[0]?.mode);
    if (!canStartBackgroundRun(autonomyMode)) {
      throw new Error(
        "Background runs are disabled in Manual autonomy mode. Switch this workspace to Supervised or Autonomous to start one.",
      );
    }
    const plan = await planOf(context.userId);
    if (plan.backgroundJobs <= 0) {
      throw new Error("Background jobs are not on this plan. Composer in the panel still runs.");
    }
    await failStaleJobs(context.userId);
    // A request may carry only what changed since the saved copy: make it whole first.
    const { expandAgentFiles } = await import("@/lib/workspace/agent-base");
    const whole = await expandAgentFiles(
      (text, params) => sql.query(text, params),
      data,
      context.userId,
    );
    if (!whole.ok) {
      const { RESEND_FILES } = await import("@/lib/agent/wire");
      throw new Error(RESEND_FILES);
    }
    const { sanitizeAgentInput } = await import("@/lib/security/agent-guard.server");
    const clean = sanitizeAgentInput(whole.raw);
    if ("error" in clean) throw new Error(clean.error);

    let agentName: string | null = null;
    const agentId = typeof data.agentId === "string" && data.agentId ? data.agentId : null;
    if (agentId) {
      if (!plan.acp) throw new Error("External agents are not on this plan.");
      if (isBuiltinAgentId(agentId)) {
        agentName = builtinById(agentId)?.name ?? "ACP";
      } else {
        const agents = await sql<{ name: string }>`
          select name from user_agents where id = ${agentId} and user_id = ${context.userId}
        `;
        if (!agents[0]) throw new Error("That agent is not on this account.");
        agentName = agents[0].name;
      }
    }

    const id = `job_${crypto.randomUUID()}`;
    const payload: AgentInput = {
      ...clean,
      agentId,
      unattended: true,
      approvedScripts: [],
    };
    const job = {
      id,
      userId: context.userId,
      projectId,
      kind: agentId ? "acp" : "composer",
      agentId,
      instruction: clean.instruction,
      payload,
    } as const;
    // The cap is checked by the insert itself, so two starts at once cannot both take the last slot.
    if (
      !(await insertQueuedJob((text, params) => sql.query(text, params), job, plan.backgroundJobs))
    ) {
      throw new Error(
        `Queue full (${plan.backgroundJobs} of ${plan.backgroundJobs} background ${plan.backgroundJobs === 1 ? "job" : "jobs"} on ${plan.name}).`,
      );
    }

    const { runJob } = await import("./runner.server");
    const { keepAlive } = await import("./keep-alive.server");
    // The reply goes out now; the job runs on, registered so the platform does not freeze it.
    keepAlive(runJob(id, context.userId));

    return {
      id,
      projectId,
      kind: agentId ? "acp" : "composer",
      agentId,
      agentName,
      instruction: clean.instruction,
      status: "queued",
      text: null,
      edits: null,
      error: null,
      createdAt: new Date().toISOString(),
      finishedAt: null,
    };
  });

export const cancelJob = createServerFn({ method: "POST" })
  .validator(idInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<JobRecord[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    // Only a job of the caller's is stopped: the run is aborted after the
    // row says it was theirs.
    const stopped = await sql<{ id: string; project_id: string | null }>`
      update user_jobs
      set status = 'stopped', error = ${sealText("Stopped.")}, finished_at = now()
      where id = ${id} and user_id = ${context.userId} and status in ('queued', 'running')
      returning id, project_id
    `;
    const owned = stopped[0] ?? (await sql<{ project_id: string | null }>`
      select project_id from user_jobs where id = ${id} and user_id = ${context.userId}
    `)[0];
    if (stopped[0]) {
      const { abortJob } = await import("./runner.server");
      abortJob(id);
    }
    return owned ? loadJobs(context.userId, owned.project_id) : [];
  });

/** The active workspace's server-enforced autonomy mode. */
export const getAutonomyMode = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<AutonomyModeResult> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{ mode: string }>`
      select mode from user_autonomy_policies where user_id = ${context.userId}
    `;
    return { mode: normalizeAutonomyMode(rows[0]?.mode) };
  });

/** Save the active workspace's autonomy mode; agent input cannot set policy. */
export const setAutonomyMode = createServerFn({ method: "POST" })
  .validator(autonomyModeInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<AutonomyModeResult> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    await sql`
      insert into user_autonomy_policies (user_id, mode, updated_at)
      values (${context.userId}, ${data.mode}, now())
      on conflict (user_id) do update
        set mode = excluded.mode, updated_at = now()
    `;
    return { mode: data.mode };
  });
