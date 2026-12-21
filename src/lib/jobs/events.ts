import type { Query } from "./retention.ts";

export const JOB_EVENT_TYPES = [
  "queued",
  "started",
  "paused",
  "resumed",
  "retried",
  "completed",
  "failed",
  "stopped",
] as const;

export type JobEventType = (typeof JOB_EVENT_TYPES)[number];

export type JobEvent = {
  jobId: string;
  userId: string;
  projectId: string | null;
  event: JobEventType;
};

/**
 * Append a lifecycle event only if the job still belongs to this user and project.
 * Deliberately stores no prompt, source text, model output, or execution payload.
 */
export async function recordJobEvent(query: Query, event: JobEvent): Promise<boolean> {
  const rows = await query(
    `insert into user_job_events (id, job_id, user_id, project_id, event)
     select $1, j.id, j.user_id, j.project_id, $5
     from user_jobs j
     where j.id = $2 and j.user_id = $3
       and j.project_id is not distinct from $4
     returning id`,
    [crypto.randomUUID(), event.jobId, event.userId, event.projectId, event.event],
  );
  return rows.length > 0;
}
