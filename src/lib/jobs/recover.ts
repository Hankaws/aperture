import type { Query } from "./retention.ts";

/** A worker marks its job every ten seconds. Silent for this long, it is gone. */
export const ABANDONED_SECONDS = 60;
/** Automatic continuations of one attempt. A job that keeps ending its server is not tried forever. */
export const MAX_RECOVERIES = 2;
/** The code has moved on after this long: the person decides. */
const RECOVER_WITHIN_HOURS = 24;

export const STALE_JOB_ERROR =
  "Stopped: the server ended this job before it finished. Retry it to go on.";
export const STALE_AGENT_ERROR =
  "Stopped: the server lost contact with the outside agent. The agent may have finished or changed something on its side. Check there before you retry.";

// A claim by a version without the mark leaves job_seen_at older than the claim.
// Those rows keep the slower rule in failStaleJobsForProject.
export const ABANDONED = `j.status = 'running' and j.job_seen_at >= j.job_claimed_at
  and j.job_seen_at < now() - interval '${ABANDONED_SECONDS} seconds'`;

/**
 * Deals with jobs whose server is gone, for one project, or for every account when
 * `scope` is null (the timer). Queues each again for any server to continue, which
 * goes through the same claim, policy, schedule and budget checks as a new job.
 * One that cannot be continued is failed: an outside agent, whose work here cannot
 * be checked, or a job that has already been continued too often.
 */
export async function recoverAbandonedJobs(
  query: Query,
  scope: { userId: string; projectId: string | null } | null,
  errors: { stale: string; agent: string },
  limit = 30,
): Promise<{ id: string; userId: string }[]> {
  const params = [limit, ...(scope ? [scope.userId, scope.projectId] : [])];
  const within = scope ? "and j.user_id = $2 and j.project_id is not distinct from $3" : "";
  const gone = (more: string) => `select j.id from user_jobs j
    where ${ABANDONED} ${within} ${more}
    order by j.job_seen_at limit $1 for update skip locked`;
  const requeued = await query(
    `with gone as (${gone(`and j.kind = 'composer' and j.agent_id is null and j.payload is not null
        and j.recoveries < ${MAX_RECOVERIES}
        and j.job_seen_at > now() - interval '${RECOVER_WITHIN_HOURS} hours'`)})
     update user_jobs u set status = 'queued', recoveries = u.recoveries + 1,
       ran_seconds = u.ran_seconds + ceil(extract(epoch from u.job_seen_at - u.job_claimed_at))::int
     from gone where u.id = gone.id
     returning u.id, u.user_id`,
    params,
  );
  // The rest of the abandoned ones: what could be continued is queued by now.
  const at = params.length;
  await query(
    `with gone as (${gone(`and not (j.kind = 'composer' and j.agent_id is null and j.payload is not null
        and j.recoveries < ${MAX_RECOVERIES}
        and j.job_seen_at > now() - interval '${RECOVER_WITHIN_HOURS} hours')`)})
     update user_jobs u set status = 'failed', finished_at = now(),
       error = case when u.agent_id is null then $${at + 1} else $${at + 2} end
     from gone where u.id = gone.id`,
    [...params, errors.stale, errors.agent],
  );
  return requeued.map((row) => ({ id: String(row.id), userId: String(row.user_id) }));
}

/** Continued jobs that no server has picked up yet, because the one that queued them ended too. */
export async function waitingToContinue(query: Query, limit: number) {
  const rows = await query(
    `select id, user_id from user_jobs where status = 'queued' and recoveries > 0
      order by random() limit $1`,
    [limit],
  );
  return rows.map((row) => ({ id: String(row.id), userId: String(row.user_id) }));
}
