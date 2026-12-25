import type { AgentInput } from "@/lib/agent/types";
import { openText, sealText } from "@/lib/security/at-rest";
import { sanitizeAgentInput } from "@/lib/security/agent-guard.server";
import { completeComposerJob, jobEdits } from "./results.server";
import { claimQueuedJob, holdsClaim } from "./claim";
import { monitorClaim } from "./claim-monitor";
import { dropSteps, loadProgress, markCounted, modelSteps, saveStep } from "./steps";
import { jobFigures } from "./figures";
import { addUp, newMeter } from "@/lib/agent/figures";
import { MODEL_STEP, type StepJournal } from "@/lib/agent/journal";
import { canStartBackgroundRun } from "@/lib/agent/autonomy";
import { backgroundPolicy } from "@/lib/agent/restored-policy";
import { operatorCredentialFloor } from "@/lib/security/credential-floor";
import type { Bill } from "@/lib/agent/spending";
import type { FailureKind } from "@/lib/agent/provider-failure";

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
    figures: unknown;
  }>`
    select schedule_id, payload, agent_id, project_id, figures from user_jobs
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
  const floor = operatorCredentialFloor();
  // Register cancellation before claiming so cancelJob can abort the claim window.
  const ctrl = new AbortController();
  active.set(id, ctrl);
  const release = () => {
    if (active.get(id) === ctrl) active.delete(id);
  };
  const query = (text: string, params: unknown[]) =>
    sql.query<Record<string, unknown>>(text, params);
  let claimedAt: string | null;
  try {
    claimedAt = await claimQueuedJob(query, { id, userId }, floor);
  } catch (error) {
    release();
    throw error;
  }
  if (!claimedAt) {
    release();
    if (row.schedule_id) {
      await sql`update user_jobs set status='stopped',finished_at=now(),error=${sealText("This schedule is no longer enabled or permitted.")} where id=${id} and user_id=${userId} and status='queued' and not schedule_allowed(user_id,project_id,schedule_id,${floor}::timestamptz)`;
      return;
    }
    const policy = await backgroundPolicy(sql, userId, row.project_id);
    if (!policy || !canStartBackgroundRun(policy.mode) || !policy.allowBackgroundJobs) {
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
  const claim = { id, userId, claimedAt };
  const monitor = monitorClaim(ctrl, () => holdsClaim(query, claim));
  const figures = jobFigures(query, claim, row.figures);
  const failRun = async (message: string) => {
    await sql`
      update user_jobs
      set status = 'failed', error = ${sealText(message)}, finished_at = now()
      where id = ${id} and user_id = ${userId} and status = 'running'
        and job_claimed_at = ${claimedAt}::timestamptz
    `;
  };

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
        {
          userId,
          emit: (event) => {
            if (event.type === "figures")
              void figures.save(addUp([...figures.before, ...event.models]));
          },
          signal: ctrl.signal,
        },
      );
      if (!(await monitor.check())) return;
      if (!result.ok) {
        await failRun(result.error);
        return;
      }
      const edits = JSON.stringify(jobEdits(result.edits, input));
      await sql`
        update user_jobs
        set status = 'done', result_text = ${sealText(result.text)}, result_edits = ${sealText(edits)},
            payload = null, finished_at = now()
        where id = ${id} and user_id = ${userId} and status = 'running'
          and job_claimed_at = ${claimedAt}::timestamptz
      `;
      return;
    }

    const { resolveModel, recordAgentRun } = await import("@/lib/billing/api");
    const progress = await loadProgress(query, claim);
    const resolved = await resolveModel(userId, input.source, { counted: progress.counted });
    if (!resolved.ok) {
      await failRun(resolved.error);
      return;
    }
    const { runAgentLoop } = await import("@/lib/agent/loop.server");
    if (!(await monitor.check())) return;
    // Until the run gets a step further than the servers before it.
    let stuck = modelSteps(progress.steps) > 0;
    const { hosted, cents } = resolved;
    const bills: { first?: Bill; second?: Bill } = {};
    const counted = { first: progress.counted, second: progress.secondCounted };
    // Each model once for this attempt, however many servers it takes. Marked first: a server
    // that ends in between leaves the run uncounted rather than counted twice.
    const count = async () => {
      for (const model of ["first", "second"] as const) {
        const bill = bills[model];
        if (!bill || counted[model]) continue;
        counted[model] = true;
        await markCounted(query, claim, model);
        await recordAgentRun(userId, bill.hosted, bill.cents);
      }
    };
    const journal: StepJournal = {
      saved: progress.steps,
      save: async (step, stepResult) => {
        let saved = false;
        try {
          saved = await saveStep(query, claim, step, stepResult);
        } finally {
          // Not ours any more, or no way to tell. The job is stopped or handed over, not failed.
          if (!saved) ctrl.abort();
        }
        if (!saved) throw new Error("This job is no longer this server's to finish.");
        if (!step.startsWith(MODEL_STEP)) return;
        stuck = false;
        await count();
      },
    };
    const result = await runAgentLoop(input, {
      provider: resolved.provider,
      apiKey: resolved.apiKey,
      base: resolved.base,
      model: resolved.model,
      userId,
      signal: ctrl.signal,
      executionPolicy,
      onSpend: (second) => {
        if (second) bills.second = second;
        else bills.first = { hosted, cents };
      },
      meter: newMeter(figures.save, figures.before),
      resume: {
        journal,
        ranSeconds: progress.ranSeconds,
        charged: progress.counted,
        secondCharged: progress.secondCounted,
      },
    });
    // Before the claim is checked: a job that failed or was stopped has cost something too.
    await count();
    if (!(await monitor.check())) return;
    if (!result.ok) {
      // The saved steps led straight to this failure, and would again: Retry starts over. A
      // provider's bad moment or a limit is not their doing, and Retry goes on from them.
      const theirs: FailureKind[] = ["request", "declined", "other"];
      if (stuck && theirs.includes(result.failure ?? "other")) await dropSteps(query, claim);
      await failRun(result.error);
      return;
    }
    await completeComposerJob(
      (q, args) => sql.query(q, args),
      { id, userId, projectId, claimedAt },
      { ...result, edits: jobEdits(result.edits, input) },
    );
  } catch (error) {
    if (ctrl.signal.aborted) return;
    await failRun(error instanceof Error ? error.message : "Job failed");
  } finally {
    monitor.release();
    release();
    await figures.save();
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
