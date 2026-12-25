import { getSql } from "@/lib/db";
import { planFor } from "@/lib/billing/plan.server";
import { openFiles, openText, sealText } from "@/lib/security/at-rest";
import { sanitizeAgentInput } from "@/lib/security/agent-guard.server";
import { operatorCredentialFloor } from "@/lib/security/credential-floor";
import { removeExpired } from "@/lib/housekeeping";
import { enqueueOccurrence } from "./schedule";
import { runJob } from "./runner.server";
import { keepAlive } from "./keep-alive.server";
import { makeRoomForJob } from "./retention";
import {
  recoverAbandonedJobs,
  STALE_AGENT_ERROR,
  STALE_JOB_ERROR,
  waitingToContinue,
} from "./recover";

/** Schedules looked at together. */
const BATCH = 10;
/** Jobs one call starts at most. They all run on the server that answers it. */
const MAX_STARTED = 50;
/** No further batch after this long: the jobs share the time that the host gives this call. */
const LOOK_FOR_MS = 10_000;

type Task = { id: string; user_id: string; project_id: string; instruction: string };

/** Jobs of any account whose server is gone: handed to this one. Few at a time, the timer comes back. */
async function continueJobs(sql: Awaited<ReturnType<typeof getSql>>) {
  const query = (text: string, params: unknown[]) =>
    sql.query<Record<string, unknown>>(text, params);
  const requeued = await recoverAbandonedJobs(
    query,
    null,
    { stale: sealText(STALE_JOB_ERROR), agent: sealText(STALE_AGENT_ERROR) },
    10,
  );
  const jobs = new Map(
    [...requeued, ...(await waitingToContinue(query, 10))].map((job) => [job.id, job.userId]),
  );
  for (const [id, userId] of jobs) keepAlive(runJob(id, userId));
  return requeued.length;
}

export async function tickSchedules() {
  const sql = await getSql();
  keepAlive(removeExpired((text, params) => sql.query(text, params)));
  const continued = await continueJobs(sql);
  const stopAt = Date.now() + LOOK_FOR_MS;
  const seen: string[] = [];
  let started = 0,
    queued = 0,
    failed = 0;
  for (;;) {
    // Rotate blocked schedules behind unchecked ones. Recovery also covers a crash after enqueue.
    const tasks = await sql<Task>`
 with candidates as (
 select s.id from project_schedules s where s.enabled and s.id<>all(${seen}::text[]) and
 (s.next_run<=now() or exists (select 1 from user_jobs j where j.schedule_id=s.id and j.status in ('queued','running')))
 order by s.checked_at nulls first,s.next_run,s.id limit ${BATCH} for update skip locked
 )
 update project_schedules s set checked_at=now() from candidates c where s.id=c.id
 returning s.id,s.user_id,s.project_id,s.instruction`;
    seen.push(...tasks.map((task) => task.id));
    // One account's schedules one after the other: they share its slots.
    await Promise.all(
      [...new Set(tasks.map((task) => task.user_id))].map(async (account) => {
        for (const task of tasks.filter((t) => t.user_id === account)) {
          try {
            const start = await startOccurrence(sql, task);
            if (start) started++;
            if (start === "queued") queued++;
          } catch {
            failed++;
          }
        }
      }),
    );
    if (tasks.length < BATCH || started > MAX_STARTED - BATCH || Date.now() > stopAt) break;
  }
  return { checked: seen.length, queued, failed, continued };
}

/**
 * Queues what is due and starts it, or starts what an earlier call queued and no server has
 * begun. Null when it is not its turn, and an error when it cannot run.
 */
async function startOccurrence(
  sql: Awaited<ReturnType<typeof getSql>>,
  task: Task,
): Promise<"queued" | "again" | null> {
  const { id, user_id: userId, project_id: projectId } = task;
  await sql`update user_jobs set status='failed',finished_at=now(),error=${sealText("Scheduled run exceeded its recovery window.")}
 where schedule_id=${id} and user_id=${userId} and status='running' and coalesce(job_claimed_at,created_at)<now()-interval '15 minutes'`;
  const [active] = await sql<{
    id: string;
    status: string;
  }>`select id,status from user_jobs where schedule_id=${id} and user_id=${userId} and status in ('queued','running','paused') limit 1`;
  if (active) {
    if (active.status !== "queued") return null;
    keepAlive(runJob(active.id, userId));
    return "again";
  }
  const cap = (await planFor(userId)).backgroundJobs;
  if (cap <= 0) return null;
  // Hosted deployments also hold scheduled runs to the concurrent-job entitlement.
  const { authorizeBackgroundJobStart } = await import("@/lib/billing/enforcement.server");
  if (!(await authorizeBackgroundJobStart(userId, { database: sql })).ok) return null;
  const [snapshot] = await sql<{
    files: unknown;
    revision: string;
  }>`select files,revision::text as revision from project_workspaces
 where user_id=${userId} and project_id=${projectId} and schedule_allowed(${userId},${projectId},${id},${operatorCredentialFloor()}::timestamptz)`;
  if (!snapshot) return null;
  const files = openFiles(snapshot.files);
  if (!files) throw new Error("The saved project could not be read.");
  const clean = sanitizeAgentInput({
    projectId,
    mode: "composer",
    phase: "skip",
    instruction: openText(task.instruction),
    history: [],
    files: Object.entries(files).map(([path, content]) => ({ path, content })),
  });
  if ("error" in clean) throw new Error(clean.error);
  const jobId = "job_" + crypto.randomUUID();
  const added = await enqueueOccurrence((q, args) => sql.query(q, args), {
    id,
    userId,
    projectId,
    revision: snapshot.revision,
    jobId,
    cap,
    instruction: sealText(clean.instruction),
    payload: sealText(JSON.stringify({ ...clean, unattended: true, approvedScripts: [] })),
  });
  if (!added) return null;
  keepAlive(runJob(jobId, userId));
  keepAlive(makeRoomForJob((q, args) => sql.query(q, args), userId, projectId));
  return "queued";
}
