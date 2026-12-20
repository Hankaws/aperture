/** How long a finished background job is kept, and how many of the newest, per project. */
export const JOB_KEEP_DAYS = 30;
export const JOB_KEEP_COUNT = 30;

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
