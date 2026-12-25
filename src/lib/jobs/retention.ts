/** How long a finished background job is kept, and how many of the newest, per project. */
export const JOB_KEEP_DAYS = 30;
export const JOB_KEEP_COUNT = 30;
/** What an account's finished jobs may take together, as the database keeps them. */
export const JOB_KEEP_BYTES = 100_000_000;
/** How many rows one sweep over every account takes at most; the next one goes on. */
const SWEEP_ROWS = 1_000;

/** Runs one parameterised statement and returns its rows. */
export type Query = (text: string, params: unknown[]) => Promise<Record<string, unknown>[]>;

/**
 * Prune finished history independently for each project. A busy project must
 * not evict another project's results; queued and running jobs are untouched.
 */
export async function pruneFinishedJobs(
  query: Query,
  userId: string,
  projectId: string | null,
): Promise<number> {
  const rows = await query(
    `delete from user_jobs
      where user_id = $1
        and project_id is not distinct from $2
        and status in ('done', 'failed', 'stopped')
        and (coalesce(finished_at, created_at) < now() - make_interval(days => $3::int)
          or id not in (
            select id from user_jobs
            where user_id = $1 and project_id is not distinct from $2
            order by created_at desc limit $4
          ))
      returning id`,
    [userId, projectId, JOB_KEEP_DAYS, JOB_KEEP_COUNT],
  );
  return rows.length;
}

/**
 * For a job that starts: its project's finished ones past their time go, then the account's oldest
 * finished ones past `maxBytes`. They go whole, so Retry works on every one that is still listed.
 */
export async function makeRoomForJob(
  query: Query,
  userId: string,
  projectId: string | null,
  maxBytes = JOB_KEEP_BYTES,
): Promise<number> {
  const past = await pruneFinishedJobs(query, userId, projectId);
  const rows = await query(
    `with kept as (
       select j.id, sum(
           coalesce(pg_column_size(j.payload), 0) + coalesce(pg_column_size(j.result_text), 0)
           + coalesce(pg_column_size(j.result_edits), 0)
           + coalesce((select sum(pg_column_size(s.result)) from user_job_steps s where s.job_id = j.id), 0)
         ) over (order by j.created_at desc, j.id) as bytes
       from user_jobs j
       where j.user_id = $1 and j.status in ('done', 'failed', 'stopped')
     )
     delete from user_jobs j using kept
      where j.id = kept.id and j.user_id = $1 and kept.bytes > $2
        and j.status in ('done', 'failed', 'stopped')
      returning j.id`,
    [userId, maxBytes],
  );
  return past + rows.length;
}

/**
 * The same time limit for every account, whether or not its owner comes back: `pruneFinishedJobs`
 * only runs for a project somebody opens. It also takes a job that waited or stood still that long:
 * the code it was given is a month old. A paused one stays, for the person who paused it. A job of
 * an older version that is done gives up its copy of the project, as a new one does.
 */
export async function removeOldJobs(query: Query): Promise<number> {
  const rows = await query(
    `delete from user_jobs where id in (
       select id from user_jobs
       where status <> 'paused'
         and coalesce(finished_at, job_seen_at, job_claimed_at, created_at)
           < now() - make_interval(days => $1::int)
       limit $2
     ) returning id`,
    [JOB_KEEP_DAYS, SWEEP_ROWS],
  );
  await query(
    `update user_jobs set payload = null where id in (
       select id from user_jobs where status = 'done' and payload is not null limit $1
     )`,
    [SWEEP_ROWS],
  );
  return rows.length;
}

/**
 * For a running job that never said it was alive (one an older version claimed) and for
 * legacy queued rows without a payload. Everything else is judged by `recover.ts`.
 */
const JOB_STALE_MINUTES = 15;
export const STALE = `(j.status = 'running' or (j.status = 'queued' and j.payload is null))
  and coalesce(j.job_claimed_at, j.created_at) < now() - interval '${JOB_STALE_MINUTES} minutes'`;

/**
 * Mark abandoned jobs failed only within the requested project. Null is the
 * local/unassigned workspace and is deliberately matched with IS NOT DISTINCT FROM.
 */
export async function failStaleJobsForProject(
  query: Query,
  userId: string,
  projectId: string | null,
  sealedError: string,
): Promise<number> {
  const rows = await query(
    `update user_jobs j
      set status = 'failed', error = $3, finished_at = now()
      where j.user_id = $1 and j.project_id is not distinct from $2 and ${STALE}
      returning j.id`,
    [userId, projectId, sealedError],
  );
  return rows.length;
}
