import type { Query } from "./retention.ts";

/**
 * Moves a queued job to running for exactly one worker, and only while the
 * latest saved policy, schedule and project limits still permit it. Returns the
 * claim's timestamp, which every later write by that worker must match, or null.
 */
export async function claimQueuedJob(
  query: Query,
  job: { id: string; userId: string },
  floor: string | null,
): Promise<string | null> {
  const rows = await query(
    `update user_jobs as j set status = 'running', job_claimed_at = now(), job_seen_at = now()
      where j.id = $1 and j.user_id = $2 and j.status = 'queued'
        and aperture_autonomy_mode(j.user_id, j.project_id, $3::timestamptz) <> 'manual'
        and (j.schedule_id is null
          or schedule_allowed(j.user_id, j.project_id, j.schedule_id, $3::timestamptz))
        and project_job_slot(j.user_id, j.project_id)
      returning j.job_claimed_at::text as claimed_at`,
    [job.id, job.userId, floor],
  );
  return rows[0] ? String(rows[0].claimed_at) : null;
}

export type Claim = { id: string; userId: string; claimedAt: string };

/** How often a worker says it is still there. Well under `ABANDONED_SECONDS` (recover.ts). */
const SEEN_EVERY_SECONDS = 10;

/**
 * Whether this worker still holds the job: not stopped, expired, retried or deleted.
 * Asking also marks the worker as alive, now and then, so that nobody takes the job over.
 */
export async function holdsClaim(query: Query, claim: Claim): Promise<boolean> {
  const rows = await query(
    `with seen as (
        update user_jobs set job_seen_at = now()
          where id=$1 and user_id=$2 and status='running' and job_claimed_at=$3::timestamptz
            and (job_seen_at is null
              or job_seen_at < now() - interval '${SEEN_EVERY_SECONDS} seconds')
      )
      select exists (
        select 1 from user_jobs where id=$1 and user_id=$2
          and status='running' and job_claimed_at=$3::timestamptz
      ) and not aperture_account_deleted($2) as current`,
    [claim.id, claim.userId, claim.claimedAt],
  );
  return rows[0]?.current === true;
}
