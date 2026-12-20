import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { builtinById, isBuiltinAgentId } from "@/lib/acp/kinds";
import type { JobRecord } from "./types";
import { JOB_KEEP_COUNT, pruneFinishedJobs } from "./retention";
import { insertQueuedJob } from "./slots";
import { agentInput, idInput } from "@/lib/security/inputs";
import { openText, sealText } from "@/lib/security/at-rest";
import { canStartBackgroundRun, normalizeAutonomyMode } from "@/lib/agent/autonomy";

function asIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return new Date().toISOString();
}

type JobRow = {
  id: string;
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
 * Past this, a job that still says queued or running is not running: the
 * function that ran it hit its time limit or was stopped. Longer than any
 * function may run, so a live job is never marked.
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
      and status in ('queued', 'running')
      and created_at < now() - make_interval(mins => ${JOB_STALE_MINUTES})
  `;
}

async function loadJobs(userId: string): Promise<JobRecord[]> {
  await failStaleJobs(userId);
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  // Finished jobs are kept for 30 days and only the newest 30: their replies hold the person's code.
  await pruneFinishedJobs((text, params) => sql.query(text, params), userId);
  const rows = await sql<JobRow>`
    select j.id, j.kind, j.agent_id, j.instruction, j.status, j.result_text, j.result_edits,
           j.error, j.created_at, j.finished_at, a.name as agent_name
    from user_jobs j
    left join user_agents a on a.id = j.agent_id
    where j.user_id = ${userId}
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
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<JobRecord[]> => loadJobs(context.userId));

export const startJob = createServerFn({ method: "POST" })
  .validator(agentInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<JobRecord> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const policyRows = await sql<{ mode: string }>`
      select mode from user_autonomy_policies where user_id = ${context.userId}
    `;
    const autonomyMode = normalizeAutonomyMode(policyRows[0]?.mode);
    if (!canStartBackgroundRun(autonomyMode)) {
      throw new Error("Background runs are disabled in Manual autonomy mode. Switch this workspace to Supervised or Autonomous to start one.");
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
    const job = {
      id,
      userId: context.userId,
      kind: agentId ? "acp" : "composer",
      agentId,
      instruction: clean.instruction,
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
    keepAlive(runJob(id, context.userId, { ...clean, agentId }, agentId));

    return {
      id,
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
    const stopped = await sql<{ id: string }>`
      update user_jobs
      set status = 'stopped', error = ${sealText("Stopped.")}, finished_at = now()
      where id = ${id} and user_id = ${context.userId} and status in ('queued', 'running')
      returning id
    `;
    if (stopped[0]) {
      const { abortJob } = await import("./runner.server");
      abortJob(id);
    }
    return loadJobs(context.userId);
  });

/** The active workspace's server-enforced autonomy mode. */
export const getAutonomyMode = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ mode: import("@/lib/agent/autonomy").AutonomyMode }> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{ mode: string }>`
      select mode from user_autonomy_policies where user_id = ${context.userId}
    `;
    const { normalizeAutonomyMode } = await import("@/lib/agent/autonomy");
    return { mode: normalizeAutonomyMode(rows[0]?.mode) };
  });

/** Persist the active workspace's autonomy mode. The server never accepts policy fields from agent input. */
export const setAutonomyMode = createServerFn({ method: "POST" })
  .validator((data: { mode?: unknown }) => {
    const { isAutonomyMode } = requireAutonomyModeValidation();
    if (!data || !isAutonomyMode(data.mode)) throw new Error("Choose Manual, Supervised or Autonomous mode.");
    return { mode: data.mode };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ mode: import("@/lib/agent/autonomy").AutonomyMode }> => {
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

function requireAutonomyModeValidation() {
  // Kept local to the validator so untrusted request data is checked before DB access.
  return { isAutonomyMode: (value: unknown): value is import("@/lib/agent/autonomy").AutonomyMode =>
    value === "manual" || value === "supervised" || value === "autonomous" };
}
