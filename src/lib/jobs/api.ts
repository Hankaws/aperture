import { createServerFn } from "@tanstack/react-start";
import type { AgentInput } from "@/lib/agent/types";
import { authMiddleware } from "@/lib/auth/middleware";
import { builtinById, isBuiltinAgentId } from "@/lib/acp/kinds";
import type { JobEventRecord, JobRecord } from "./types";
import { failStaleJobsForProject, JOB_KEEP_COUNT, pruneFinishedJobs } from "./retention";
import { insertQueuedJob, retryQueuedJob } from "./slots";
import { agentInput, autonomyModeInput, jobCancelInput, jobListInput } from "@/lib/security/inputs";
import { readJobMemoryReceipt } from "./results.server";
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
  result_memory_receipt: string | null;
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
  const memoryReceipt = readJobMemoryReceipt(row);
  const builtin = row.agent_id ? builtinById(row.agent_id) : null;
  return {
    id: row.id,
    projectId: row.project_id,
    kind: row.kind === "acp" ? "acp" : "composer",
    agentId: row.agent_id,
    agentName: agentName ?? row.agent_name ?? builtin?.name ?? null,
    instruction: openText(row.instruction),
    status: (["queued", "running", "paused", "done", "failed", "stopped"] as const).includes(
      row.status as JobRecord["status"],
    )
      ? (row.status as JobRecord["status"])
      : "failed",
    text: row.result_text == null ? null : openText(row.result_text),
    edits,
    ...(memoryReceipt ? { memoryReceipt } : {}),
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
async function failStaleJobs(userId: string, projectId: string | null) {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  await failStaleJobsForProject(
    (text, params) => sql.query(text, params),
    userId,
    projectId,
    sealText(STALE_JOB_ERROR),
    JOB_STALE_MINUTES,
  );
}

async function loadJobs(userId: string, projectId: string | null): Promise<JobRecord[]> {
  await failStaleJobs(userId, projectId);
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  // Finished jobs are kept for 30 days and only the newest 30: their replies hold the person's code.
  await pruneFinishedJobs((text, params) => sql.query(text, params), userId, projectId);
  const rows = await sql<JobRow>`
    select j.id, j.project_id, j.kind, j.agent_id, j.instruction, j.status, j.result_text, j.result_edits, j.result_memory_receipt,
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
    await failStaleJobs(context.userId, data.projectId ?? null);
    const { resumeQueuedJobs } = await import("./runner.server");
    await resumeQueuedJobs(context.userId, data.projectId);
    return loadJobs(context.userId, data.projectId);
  });

/** Recent lifecycle events for the authenticated user's active project. */
export const listJobEvents = createServerFn({ method: "POST" })
  .validator(jobListInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobEventRecord[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{
      id: string | number;
      job_id: string;
      event: JobEventRecord["event"];
      created_at: unknown;
    }>`
      select id, job_id, event, created_at
      from user_job_events
      where user_id = ${context.userId}
        and project_id is not distinct from ${data.projectId}
      order by id desc
      limit 100
    `;
    return rows.map((row) => ({
      id: String(row.id),
      jobId: row.job_id,
      event: row.event,
      createdAt: asIso(row.created_at),
    }));
  });

export const startJob = createServerFn({ method: "POST" })
  .validator(agentInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobRecord> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const projectId = data.projectId ?? null;
    const policyRows = projectId
      ? await sql<{ mode: string; allow_background_jobs: boolean }>`
          select coalesce(pp.mode, up.mode, 'supervised') as mode,
                 coalesce(ep.allow_background_jobs, true) as allow_background_jobs
          from user_projects p
          left join project_autonomy_policies pp
            on pp.user_id = p.user_id and pp.project_id = p.id
          left join user_autonomy_policies up on up.user_id = p.user_id
          left join project_execution_policies ep
            on ep.user_id = p.user_id and ep.project_id = p.id
          where p.id = ${projectId} and p.user_id = ${context.userId}
        `
      : await sql<{ mode: string; allow_background_jobs: boolean }>`
          select mode, true as allow_background_jobs
          from user_autonomy_policies where user_id = ${context.userId}
        `;
    if (projectId && !policyRows[0]) throw new Error("Project not found.");
    const autonomyMode = normalizeAutonomyMode(policyRows[0]?.mode);
    if (policyRows[0]?.allow_background_jobs === false) {
      throw new Error("Background jobs are disabled by this project's execution policy.");
    }
    if (!canStartBackgroundRun(autonomyMode)) {
      throw new Error(
        "Background runs are disabled in Manual autonomy mode. Switch this workspace to Supervised or Autonomous to start one.",
      );
    }
    const plan = await planOf(context.userId);
    if (plan.backgroundJobs <= 0) {
      throw new Error("Background jobs are not on this plan. Composer in the panel still runs.");
    }
    await failStaleJobs(context.userId, data.projectId ?? null);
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
      const { loadProjectExecutionPolicy } = await import("@/lib/agent/execution-policy.server");
      const { allowsOpaqueAgent } = await import("@/lib/agent/execution-policy");
      const executionPolicy = await loadProjectExecutionPolicy(context.userId, projectId);
      if (!allowsOpaqueAgent(executionPolicy)) {
        throw new Error(
          "This project's execution policy restricts one or more capabilities required by external agents.",
        );
      }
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
  .validator(jobCancelInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobRecord[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    // A job can only be stopped from the project whose history is currently open.
    const stopped = await sql<{ id: string }>`
      update user_jobs
      set status = 'stopped', error = ${sealText("Stopped.")}, finished_at = now()
      where id = ${data.id} and user_id = ${context.userId}
        and project_id is not distinct from ${data.projectId}
        and status in ('queued', 'running', 'paused')
      returning id
    `;
    if (stopped[0]) {
      const { abortJob } = await import("./runner.server");
      abortJob(data.id);
    }
    return loadJobs(context.userId, data.projectId);
  });

/** Retry a failed or stopped job from its encrypted payload, within the same project and plan limits. */
export const retryJob = createServerFn({ method: "POST" })
  .validator(jobCancelInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobRecord[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{ id: string; agent_id: string | null }>`
      select id, agent_id from user_jobs
      where id = ${data.id} and user_id = ${context.userId}
        and project_id is not distinct from ${data.projectId}
        and status in ('failed', 'stopped') and payload is not null
    `;
    const job = rows[0];
    if (!job) {
      throw new Error(
        "This job cannot be retried. Its saved execution payload may be unavailable.",
      );
    }
    const policyRows = data.projectId
      ? await sql<{ mode: string; allow_background_jobs: boolean }>`
          select coalesce(pp.mode, up.mode, 'supervised') as mode,
                 coalesce(ep.allow_background_jobs, true) as allow_background_jobs
          from user_projects p
          left join project_autonomy_policies pp
            on pp.user_id = p.user_id and pp.project_id = p.id
          left join user_autonomy_policies up on up.user_id = p.user_id
          left join project_execution_policies ep
            on ep.user_id = p.user_id and ep.project_id = p.id
          where p.id = ${data.projectId} and p.user_id = ${context.userId}
        `
      : await sql<{ mode: string; allow_background_jobs: boolean }>`
          select mode, true as allow_background_jobs
          from user_autonomy_policies where user_id = ${context.userId}
        `;
    if (data.projectId && !policyRows[0]) throw new Error("Project not found.");
    if (policyRows[0]?.allow_background_jobs === false) {
      throw new Error("Background jobs are disabled by this project's execution policy.");
    }
    if (job.agent_id) {
      const { loadProjectExecutionPolicy } = await import("@/lib/agent/execution-policy.server");
      const { allowsOpaqueAgent } = await import("@/lib/agent/execution-policy");
      const executionPolicy = await loadProjectExecutionPolicy(context.userId, data.projectId);
      if (!allowsOpaqueAgent(executionPolicy)) {
        throw new Error(
          "This project's execution policy restricts one or more capabilities required by external agents.",
        );
      }
    }
    if (!canStartBackgroundRun(normalizeAutonomyMode(policyRows[0]?.mode))) {
      throw new Error("Background runs are disabled in Manual autonomy mode.");
    }
    const plan = await planOf(context.userId);
    if (plan.backgroundJobs <= 0) {
      throw new Error("Background jobs are not on this plan.");
    }
    const retried = await retryQueuedJob(
      (text, params) => sql.query(text, params),
      { id: data.id, userId: context.userId, projectId: data.projectId },
      plan.backgroundJobs,
    );
    if (!retried) {
      throw new Error("No background job slot is available, or this job has already changed.");
    }
    const { runJob } = await import("./runner.server");
    const { keepAlive } = await import("./keep-alive.server");
    keepAlive(runJob(data.id, context.userId));
    return loadJobs(context.userId, data.projectId);
  });

/** Pause only jobs that have not started; running agents cannot be checkpointed safely. */
export const pauseJob = createServerFn({ method: "POST" })
  .validator(jobCancelInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobRecord[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const paused = await sql<{ id: string }>`
      update user_jobs
      set status = 'paused'
      where id = ${data.id} and user_id = ${context.userId}
        and project_id is not distinct from ${data.projectId}
        and status = 'queued'
      returning id
    `;
    if (!paused[0]) {
      const rows = await sql<{ status: string }>`
        select status from user_jobs
        where id = ${data.id} and user_id = ${context.userId}
          and project_id is not distinct from ${data.projectId}
      `;
      if (rows[0]?.status === "running") {
        throw new Error("A running job cannot be paused safely yet. Stop it instead.");
      }
    }
    return loadJobs(context.userId, data.projectId);
  });

/** Resume a paused job from its encrypted queued payload, starting a fresh run. */
export const resumeJob = createServerFn({ method: "POST" })
  .validator(jobCancelInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobRecord[]> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const policyRows = data.projectId
      ? await sql<{ mode: string; allow_background_jobs: boolean }>`
          select coalesce(pp.mode, up.mode, 'supervised') as mode,
                 coalesce(ep.allow_background_jobs, true) as allow_background_jobs
          from user_projects p
          left join project_autonomy_policies pp
            on pp.user_id = p.user_id and pp.project_id = p.id
          left join user_autonomy_policies up on up.user_id = p.user_id
          left join project_execution_policies ep
            on ep.user_id = p.user_id and ep.project_id = p.id
          where p.id = ${data.projectId} and p.user_id = ${context.userId}
        `
      : await sql<{ mode: string; allow_background_jobs: boolean }>`
          select mode, true as allow_background_jobs
          from user_autonomy_policies where user_id = ${context.userId}
        `;
    if (data.projectId && !policyRows[0]) throw new Error("Project not found.");
    if (policyRows[0]?.allow_background_jobs === false) {
      throw new Error("Background jobs are disabled by this project's execution policy.");
    }
    if (!canStartBackgroundRun(normalizeAutonomyMode(policyRows[0]?.mode))) {
      throw new Error("Background runs are disabled in Manual autonomy mode.");
    }
    const pausedRows = await sql<{ agent_id: string | null }>`
      select agent_id from user_jobs
      where id = ${data.id} and user_id = ${context.userId}
        and project_id is not distinct from ${data.projectId} and status = 'paused'
    `;
    if (pausedRows[0]?.agent_id) {
      const { loadProjectExecutionPolicy } = await import("@/lib/agent/execution-policy.server");
      const { allowsOpaqueAgent } = await import("@/lib/agent/execution-policy");
      const executionPolicy = await loadProjectExecutionPolicy(context.userId, data.projectId);
      if (!allowsOpaqueAgent(executionPolicy)) {
        throw new Error(
          "This project's execution policy restricts one or more capabilities required by external agents.",
        );
      }
    }
    const resumed = await sql<{ id: string }>`
      update user_jobs
      set status = 'queued', error = null, finished_at = null
      where id = ${data.id} and user_id = ${context.userId}
        and project_id is not distinct from ${data.projectId}
        and status = 'paused'
      returning id
    `;
    if (resumed[0]) {
      const { runJob } = await import("./runner.server");
      const { keepAlive } = await import("./keep-alive.server");
      keepAlive(runJob(data.id, context.userId));
    }
    return loadJobs(context.userId, data.projectId);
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
