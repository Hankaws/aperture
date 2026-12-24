import type { Query } from "./retention.ts";
import { sealText } from "../security/at-rest.ts";
import type { AgentInput } from "../agent/types.ts";

export type QueuedJob = {
  id: string;
  userId: string;
  projectId: string | null;
  kind: "acp" | "composer";
  agentId: string | null;
  instruction: string;
  payload: AgentInput;
};

/**
 * Inserts a queued job in the lowest free slot below `cap`, or returns false
 * when every slot is taken. The insert and the check are one statement and the
 * unique index on live slots settles a tie, so the cap holds when starts race.
 */
export async function insertQueuedJob(query: Query, job: QueuedJob, cap: number): Promise<boolean> {
  // Each lost tie means another start took a slot, so `cap` tries settle it.
  for (let attempt = 0; attempt < cap; attempt++) {
    const rows = await query(
      `with free as (
         select s from generate_series(0, $6::int - 1) as s
         where s not in (
           select slot from user_jobs
           where user_id = $2 and status in ('queued', 'running', 'paused') and slot is not null
         )
         order by s
         limit 1
       ),
       added as (
         insert into user_jobs (id, user_id, kind, agent_id, instruction, status, slot, payload, project_id)
         select $1, $2, $3, $4, $5, 'queued', s, $7, $8 from free
         on conflict do nothing
         returning id
       )
       select (select count(*) from free)::int as free, (select count(*) from added)::int as added`,
      [
        job.id,
        job.userId,
        job.kind,
        job.agentId,
        sealText(job.instruction),
        cap,
        sealText(JSON.stringify(job.payload)),
        job.projectId,
      ],
    );
    if (Number(rows[0]?.added) > 0) return true;
    if (Number(rows[0]?.free) === 0) return false;
  }
  return false;
}

/**
 * Requeue a finished job from its encrypted payload in an available account
 * slot. The partial unique index arbitrates concurrent retries and starts.
 */
export async function retryQueuedJob(
  query: Query,
  job: { id: string; userId: string; projectId: string | null },
  cap: number,
): Promise<boolean> {
  try {
    const rows = await query(
      `with free as (
         select s from generate_series(0, $4::int - 1) as s
         where s not in (
           select slot from user_jobs
           where user_id = $2 and status in ('queued', 'running', 'paused') and slot is not null
         )
         order by s limit 1
       )
       update user_jobs
       set status = 'queued', slot = (select s from free), error = null, finished_at = null,
         recoveries = 0, ran_seconds = 0, run_counted = false, second_counted = false
       where id = $1 and user_id = $2
         and project_id is not distinct from $3
         and status in ('failed', 'stopped') and payload is not null
         and exists (select 1 from free)
       returning id`,
      [job.id, job.userId, job.projectId, cap],
    );
    return rows.length > 0;
  } catch (error) {
    // A concurrent start/retry may claim the same free slot after our CTE
    // reads it. Treat only that slot-index race as an unavailable slot.
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "23505" &&
      "constraint" in error &&
      error.constraint === "user_jobs_live_slot_idx"
    ) {
      return false;
    }
    throw error;
  }
}
