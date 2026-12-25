import type { KnownJob } from "./known.ts";
import { ABANDONED } from "./recover.ts";
import { JOB_KEEP_COUNT, JOB_KEEP_DAYS, STALE, type Query } from "./retention.ts";

/** One look at a project's jobs, and what it says there is to do about them. */
export type JobList = {
  /** Newest first. One of the `known` jobs that has not changed is only its `id` and `same`. */
  rows: Record<string, unknown>[];
  /** The server of a running one is gone: `recoverAbandonedJobs` and `failStaleJobsForProject`. */
  gone: boolean;
  /** Finished ones are past the time or the number that is kept: `pruneFinishedJobs`. */
  past: boolean;
  /** Some are queued, and any server may start them. */
  waiting: boolean;
};

export async function readJobs(
  query: Query,
  userId: string,
  projectId: string | null,
  known: KnownJob[] = [],
): Promise<JobList> {
  // The long texts are read from the disk only for jobs the browser does not have. They change
  // with the job's end; what it used is written once more after that, so the mark holds it too.
  const rows = await query(
    `with mine as (
       select j.id, j.status, a.name as agent_name,
         md5(row(j.status, j.finished_at, j.figures, j.error, a.name)::text) as mark,
         (${ABANDONED}) or (${STALE}) as gone,
         j.status in ('done', 'failed', 'stopped') as ended,
         coalesce(j.finished_at, j.created_at) < now() - interval '${JOB_KEEP_DAYS} days' as old,
         row_number() over (order by j.created_at desc) as nth
       from user_jobs j
       left join user_agents a on a.id = j.agent_id
       where j.user_id = $1 and j.project_id is not distinct from $2
     ),
     found as (
       select bool_or(gone) as gone, bool_or(status = 'queued') as waiting,
         bool_or(ended and (old or nth > ${JOB_KEEP_COUNT})) as past
       from mine
     )
     select mine.id, mine.mark, known.id is not null as same,
       found.gone, found.past, found.waiting,
       j.project_id, j.kind, j.agent_id, mine.agent_name, j.instruction, j.status,
       j.result_text, j.result_edits, j.result_memory_receipt, j.figures, j.error,
       j.created_at, j.finished_at,
       (select count(*)::int from user_job_steps s
         where s.job_id = j.id and s.step like 'model#%') as saved_steps
     from mine cross join found
     left join jsonb_to_recordset($3::jsonb) as known(id text, mark text)
       on known.id = mine.id and known.mark = mine.mark
     left join user_jobs j on j.id = mine.id and known.id is null
     where mine.nth <= ${JOB_KEEP_COUNT}
     order by mine.nth`,
    [userId, projectId, JSON.stringify(known)],
  );
  const [first] = rows;
  return {
    rows,
    gone: first?.gone === true,
    past: first?.past === true,
    waiting: first?.waiting === true,
  };
}
