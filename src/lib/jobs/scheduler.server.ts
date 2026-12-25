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

async function sweepFounding() {
  const { checkoutOpen, paddleConfig, cancelOwnedCheckout } =
    await import("@/lib/billing/paddle.server");
  if (!checkoutOpen()) return;
  const config = paddleConfig();
  if (!config) return;
  const { recoverFounding } = await import("@/lib/billing/founding-recovery");
  const result = await recoverFounding(await getSql(), (txn, owner) =>
    cancelOwnedCheckout(config, txn, owner),
  );
  if (result.deferred) console.warn("[billing] Deferred founding checkout checks", result.deferred);
}

export async function tickSchedules() {
  keepAlive(sweepFounding().catch(() => console.warn("[billing] Founding recovery unavailable.")));
  const sql = await getSql();
  keepAlive(removeExpired((text, params) => sql.query(text, params)));
  const continued = await continueJobs(sql);
  if (
    process.env.APERTURE_FOUNDER_USER_ID?.trim() &&
    process.env.VITE_AUTH_ENABLED?.trim() === "true"
  ) {
    keepAlive(
      import("@/lib/billing/founder-history.server")
        .then(({ captureFounderDay }) => captureFounderDay(sql))
        .catch(() => console.warn("[billing] Founder snapshot deferred until next tick.")),
    );
  }
  // Rotate blocked schedules behind unchecked ones. Recovery also covers a crash after enqueue.
  const tasks = await sql<{ id: string; user_id: string; project_id: string; instruction: string }>`
 with candidates as (
 select s.id from project_schedules s where s.enabled and
 (s.next_run<=now() or exists (select 1 from user_jobs j where j.schedule_id=s.id and j.status in ('queued','running')))
 order by s.checked_at nulls first,s.next_run,s.id limit 10 for update skip locked
 )
 update project_schedules s set checked_at=now() from candidates c where s.id=c.id
 returning s.id,s.user_id,s.project_id,s.instruction`;
  let queued = 0,
    failed = 0;
  for (const task of tasks) {
    try {
      const { id, user_id: userId, project_id: projectId } = task;
      await sql`update user_jobs set status='failed',finished_at=now(),error=${sealText("Scheduled run exceeded its recovery window.")}
 where schedule_id=${id} and user_id=${userId} and status='running' and coalesce(job_claimed_at,created_at)<now()-interval '15 minutes'`;
      const [active] = await sql<{
        id: string;
        status: string;
      }>`select id,status from user_jobs where schedule_id=${id} and user_id=${userId} and status in ('queued','running','paused') limit 1`;
      if (active) {
        if (active.status === "queued") keepAlive(runJob(active.id, userId));
        continue;
      }
      const cap = (await planFor(userId)).backgroundJobs;
      if (cap <= 0) continue;
      const [snapshot] = await sql<{
        files: unknown;
        revision: string;
      }>`select files,revision::text as revision from project_workspaces
 where user_id=${userId} and project_id=${projectId} and schedule_allowed(${userId},${projectId},${id},${operatorCredentialFloor()}::timestamptz)`;
      if (!snapshot) continue;
      const files = openFiles(snapshot.files);
      if (!files) {
        failed++;
        continue;
      }
      const clean = sanitizeAgentInput({
        projectId,
        mode: "composer",
        phase: "skip",
        instruction: openText(task.instruction),
        history: [],
        files: Object.entries(files).map(([path, content]) => ({ path, content })),
      });
      if ("error" in clean) {
        failed++;
        continue;
      }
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
      if (added) {
        queued++;
        keepAlive(runJob(jobId, userId));
        keepAlive(makeRoomForJob((q, args) => sql.query(q, args), userId, projectId));
      }
    } catch {
      failed++;
    }
  }
  return { checked: tasks.length, queued, failed, continued };
}
