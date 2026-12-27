import type { Query } from "./retention.ts";
import { operatorCredentialFloor } from "../security/credential-floor.ts";

// Read recovery candidates in the same statement that rotates the batch.
export const scheduleBatchSql = `
 with candidates as (
 select s.id from project_schedules s where s.enabled and s.id<>all($1::text[]) and
 (s.next_run<=now() or exists (select 1 from user_jobs j where j.schedule_id=s.id and j.status in ('queued','running')))
 order by s.checked_at nulls first,s.next_run,s.id limit $2 for update skip locked
 )
 update project_schedules s set checked_at=now() from candidates c where s.id=c.id
 returning s.id,s.user_id,s.project_id,s.instruction,
 exists (select 1 from user_jobs j where j.schedule_id=s.id and j.user_id=s.user_id
 and j.status in ('queued','running','paused')) as has_active`;

// Lock one schedule and advance only alongside a successful slot insert.
// Coalesce missed runs, keeping the original UTC cadence.
export async function enqueueOccurrence(
  query: Query,
  task: {
    id: string;
    userId: string;
    projectId: string;
    revision: string;
    jobId: string;
    instruction: string;
    payload: string;
    cap: number;
  },
) {
  const rows = await query(
    `
 with due as (
 select s.* from project_schedules s
 where s.id=$1 and s.user_id=$2 and s.project_id=$3 and s.next_run<=now()
 and schedule_allowed($2,$3,$1,$9::timestamptz)
 and exists (select 1 from project_workspaces w where w.user_id=$2 and w.project_id=$3 and w.revision=$4::bigint)
 and not exists(select 1 from user_jobs where schedule_id=$1 and status in ('queued','running','paused'))
 and project_job_slot($2,$3)
 for update of s skip locked
 ), free as (
 select slot_id from generate_series(0,$5::int-1) slot_id where not exists (
 select 1 from user_jobs j where j.user_id=$2 and j.status in ('queued','running','paused') and j.slot=slot_id
 ) order by slot_id limit 1
 ), added as (
 insert into user_jobs(id,user_id,project_id,schedule_id,kind,instruction,payload,status,slot)
 select $6,$2,$3,$1,'composer',$7,$8,'queued',slot_id from due cross join free
 on conflict do nothing returning schedule_id
 )
 update project_schedules s set last_run=now(),
 next_run=s.next_run+ (floor(extract(epoch from now()-s.next_run)/(60*s.every_minutes))+1)::double precision * make_interval(mins=>s.every_minutes)
 from added where s.id=added.schedule_id returning s.id`,
    [
      task.id,
      task.userId,
      task.projectId,
      task.revision,
      task.cap,
      task.jobId,
      task.instruction,
      task.payload,
      operatorCredentialFloor(),
    ],
  );
  return rows.length === 1;
}
