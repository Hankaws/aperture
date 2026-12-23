import type { AgentInput } from "@/lib/agent/types";
import { openText, sealText } from "@/lib/security/at-rest";
import { sanitizeAgentInput } from "@/lib/security/agent-guard.server";
import { completeComposerJob } from "./results.server";
import { monitorClaim } from "./claim-monitor";
import { canStartBackgroundRun, normalizeAutonomyMode } from "@/lib/agent/autonomy";

type GlobalJobs = typeof globalThis & {
  __apertureJobs?: Map<string, AbortController>;
  __apertureRecoveringUsers?: Set<string>;
};

function controllers(): Map<string, AbortController> {
  const g = globalThis as GlobalJobs;
  g.__apertureJobs ??= new Map();
  return g.__apertureJobs;
}

export function abortJob(id: string) {
  const ctrl = controllers().get(id);
  ctrl?.abort();
  controllers().delete(id);
}

export async function runJob(id: string, userId: string) {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const queued = await sql<{
    schedule_id: string | null;
    payload: string | null;
    agent_id: string | null;
    project_id: string | null;
  }>`
    select schedule_id, payload, agent_id, project_id from user_jobs
    where id = ${id} and user_id = ${userId} and status = 'queued'
  `;
  const row = queued[0];
  if (!row) return;
  if (row.schedule_id) {
    const { planFor } = await import("@/lib/billing/plan.server");
    const plan = await planFor(userId);
    if (plan.backgroundJobs <= 0) {
      await sql`update user_jobs set status='stopped',finished_at=now(),error=${sealText("Scheduled jobs are no longer on this plan.")} where id=${id} and user_id=${userId} and status='queued'`;
      return;
    }
  }
  if (!row.payload) {
    await sql`
      update user_jobs set status = 'failed', error = ${sealText("This queued job predates durable job payloads and cannot be resumed. Start it again.")}, finished_at = now()
      where id = ${id} and user_id = ${userId} and status = 'queued'
    `;
    return;
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(openText(row.payload));
  } catch {
    await sql`
      update user_jobs set status = 'failed', error = ${sealText("The saved job payload could not be read. Start the task again.")}, finished_at = now()
      where id = ${id} and user_id = ${userId} and status = 'queued'
    `;
    return;
  }
  const clean = sanitizeAgentInput(decoded);
  if ("error" in clean) {
    await sql`
      update user_jobs set status = 'failed', error = ${sealText(clean.error)}, finished_at = now()
      where id = ${id} and user_id = ${userId} and status = 'queued'
    `;
    return;
  }
  const agentId = row.agent_id;
  const projectId = row.project_id;
  if ((clean.projectId ?? null) !== projectId) {
    const error = sealText("The queued project context no longer matches its job.");
    await sql`
      update user_jobs set status = 'failed', error = ${error}, finished_at = now()
      where id = ${id} and user_id = ${userId} and status = 'queued'
    `;
    return;
  }
  const input: AgentInput = {
    ...clean,
    agentId,
    projectId: projectId ?? undefined,
    phase: clean.phase ?? "skip",
  };
  // A start request and queue recovery can race in the same process. Only one
  // local runner may own this job's controller; the database claim handles other instances.
  const active = controllers();
  if (active.has(id)) return;
  // Register cancellation before claiming so cancelJob can abort the claim window.
  const ctrl = new AbortController();
  active.set(id, ctrl);
  const release = () => {
    if (active.get(id) === ctrl) active.delete(id);
  };
  let started: Array<{ id: string; claimed_at: string }>;
  try {
    // Atomically claim only while the latest server-side policy permits it.
    started = await sql<{ id: string; claimed_at: string }>`
      update user_jobs as j set status = 'running',
        job_claimed_at = now()
      where j.id = ${id} and j.user_id = ${userId} and j.status = 'queued'
        and coalesce(
          (select pp.mode from project_autonomy_policies pp
           where pp.user_id = j.user_id and pp.project_id = j.project_id),
          (select up.mode from user_autonomy_policies up where up.user_id = j.user_id),
          'supervised'
        ) <> 'manual'
        and (j.schedule_id is null or schedule_allowed(j.user_id,j.project_id,j.schedule_id))
        and project_job_slot(j.user_id, j.project_id)
      returning j.id,j.job_claimed_at::text as claimed_at
    `;
  } catch (error) {
    release();
    throw error;
  }
  if (!started[0]) {
    release();
    if (row.schedule_id) {
      await sql`update user_jobs set status='stopped',finished_at=now(),error=${sealText("This schedule is no longer enabled or permitted.")} where id=${id} and user_id=${userId} and status='queued' and not schedule_allowed(user_id,project_id,schedule_id)`;
      return;
    }
    const modeRows = await sql<{ mode: string; allow_background_jobs: boolean }>`
      select coalesce(
        (select pp.mode from project_autonomy_policies pp
         where pp.user_id = ${userId} and pp.project_id = ${row.project_id}),
        (select up.mode from user_autonomy_policies up where up.user_id = ${userId}),
        'supervised'
      ) as mode,
      coalesce(
        (select ep.allow_background_jobs from project_execution_policies ep
         where ep.user_id = ${userId} and ep.project_id = ${row.project_id}),
        true
      ) as allow_background_jobs
    `;
    if (
      !canStartBackgroundRun(normalizeAutonomyMode(modeRows[0]?.mode)) ||
      modeRows[0]?.allow_background_jobs === false
    ) {
      await sql`
        update user_jobs set status = 'stopped', error = ${sealText("Stopped because this project's policy no longer permits background execution.")}, finished_at = now()
        where id = ${id} and user_id = ${userId} and status = 'queued'
      `;
    }
    return;
  }
  if (ctrl.signal.aborted) {
    release();
    return;
  }
  const claimedAt = started[0].claimed_at;
  const monitor = monitorClaim(ctrl, async () => {
    const [row] = await sql<{ current: boolean }>`
      select exists (
        select 1 from user_jobs where id=${id} and user_id=${userId}
          and status='running' and job_claimed_at=${claimedAt}::timestamptz
      ) and not aperture_account_deleted(${userId}) as current
    `;
    return row?.current === true;
  });

  try {
    if (!(await monitor.check())) return;
    const { loadProjectExecutionPolicy } = await import("@/lib/agent/execution-policy.server");
    const executionPolicy = await loadProjectExecutionPolicy(userId, projectId);
    if (!executionPolicy.allowBackgroundJobs) {
      await sql`
        update user_jobs
        set status = 'stopped',
            error = ${sealText("Stopped because this project's policy no longer permits background execution.")},
            finished_at = now()
        where id = ${id} and user_id = ${userId} and status = 'running'
          and job_claimed_at = ${claimedAt}::timestamptz
      `;
      return;
    }
    if (agentId) {
      const { allowsOpaqueAgent } = await import("@/lib/agent/execution-policy");
      if (!allowsOpaqueAgent(executionPolicy)) {
        await sql`
          update user_jobs
          set status = 'stopped',
              error = ${sealText("Stopped because this project's policy no longer permits external agent execution.")},
              finished_at = now()
          where id = ${id} and user_id = ${userId} and status = 'running'
          and job_claimed_at = ${claimedAt}::timestamptz
        `;
        return;
      }
      const { runAcpSession } = await import("@/lib/acp/session.server");
      if (!(await monitor.check())) return;
      const result = await runAcpSession(
        { ...input, agentId },
        { userId, emit: () => undefined, signal: ctrl.signal },
      );
      if (!(await monitor.check())) return;
      if (!result.ok) {
        await sql`
          update user_jobs
          set status = 'failed', error = ${sealText(result.error)}, finished_at = now()
          where id = ${id} and user_id = ${userId} and status = 'running'
          and job_claimed_at = ${claimedAt}::timestamptz
        `;
        return;
      }
      const edits = JSON.stringify(result.edits);
      await sql`
        update user_jobs
        set status = 'done', result_text = ${sealText(result.text)}, result_edits = ${sealText(edits)}, finished_at = now()
        where id = ${id} and user_id = ${userId} and status = 'running'
          and job_claimed_at = ${claimedAt}::timestamptz
      `;
      return;
    }

    const { resolveModel, recordAgentRun } = await import("@/lib/billing/api");
    const resolved = await resolveModel(userId, input.source);
    if (!resolved.ok) {
      await sql`
        update user_jobs
        set status = 'failed', error = ${sealText(resolved.error)}, finished_at = now()
        where id = ${id} and user_id = ${userId} and status = 'running'
          and job_claimed_at = ${claimedAt}::timestamptz
      `;
      return;
    }
    const { runAgentLoop } = await import("@/lib/agent/loop.server");
    if (!(await monitor.check())) return;
    let spent = false;
    const result = await runAgentLoop(input, {
      provider: resolved.provider,
      apiKey: resolved.apiKey,
      base: resolved.base,
      model: resolved.model,
      userId,
      signal: ctrl.signal,
      executionPolicy,
      onSpend: () => {
        spent = true;
      },
    });
    // Before the claim is checked: a job that failed or was stopped has cost something too.
    if (spent) await recordAgentRun(userId, resolved.hosted, resolved.cents);
    if (!(await monitor.check())) return;
    if (!result.ok) {
      await sql`
        update user_jobs
        set status = 'failed', error = ${sealText(result.error)}, finished_at = now()
        where id = ${id} and user_id = ${userId} and status = 'running'
          and job_claimed_at = ${claimedAt}::timestamptz
      `;
      return;
    }
    await completeComposerJob(
      (q, args) => sql.query(q, args),
      { id, userId, projectId, claimedAt },
      result,
    );
  } catch (error) {
    if (ctrl.signal.aborted) return;
    const message = error instanceof Error ? error.message : "Job failed";
    await sql`
      update user_jobs
      set status = 'failed', error = ${sealText(message)}, finished_at = now()
      where id = ${id} and user_id = ${userId} and status = 'running'
          and job_claimed_at = ${claimedAt}::timestamptz
    `;
  } finally {
    monitor.release();
    release();
  }
}

/** Resume jobs that were durably queued but never claimed by the previous server instance. */
export async function resumeQueuedJobs(userId: string, projectId: string | null): Promise<void> {
  const global = globalThis as GlobalJobs;
  global.__apertureRecoveringUsers ??= new Set();
  const recoveryKey = JSON.stringify([userId, projectId]);
  if (global.__apertureRecoveringUsers.has(recoveryKey)) return;
  global.__apertureRecoveringUsers.add(recoveryKey);
  const work = (async () => {
    try {
      const { getSql } = await import("@/lib/db");
      const sql = await getSql();
      const queued = await sql<{ id: string }>`
        select id from user_jobs
        where user_id = ${userId} and project_id is not distinct from ${projectId}
          and status = 'queued'
        order by created_at asc limit 30
      `;
      await Promise.all(queued.map((job) => runJob(job.id, userId).catch(() => undefined)));
    } finally {
      global.__apertureRecoveringUsers?.delete(recoveryKey);
    }
  })();
  const { keepAlive } = await import("./keep-alive.server");
  keepAlive(work);
}
