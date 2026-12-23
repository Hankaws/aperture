import { isWaiting } from "../acp/permission.ts";
import type { Query } from "./retention.ts";
import type { ChatMessage } from "../workspace/types.ts";

export type JobNotice = {
  id: string;
  jobId: string;
  event: "completed" | "failed";
  createdAt: string;
};
export type BudgetNotice = { resource: "tokens" | "cost"; percent: number };
export type Inbox = { jobs: JobNotice[]; warnings: BudgetNotice[] };

// Only the most recent outcome of a still-visible job is actionable. A retry
// supersedes the old failure even if the next attempt fails too.
export async function readInbox(
  query: Query,
  userId: string,
  projectId: string | null,
): Promise<Inbox> {
  const rows = await query(
    `
 with recent as (
 select id,status from user_jobs where user_id=$1 and project_id is not distinct from $2
 order by created_at desc,id desc limit 30
 )
 select e.id::text as id, j.id as job_id,e.event,e.created_at
 from recent j
 cross join lateral (
 select id,event,created_at from user_job_events
 where user_id=$1 and project_id is not distinct from $2 and job_id=j.id
 and event in ('completed','failed') order by id desc limit 1
 ) e
 left join job_notification_reads r on r.event_id=e.id
 where r.event_id is null and ((j.status='done' and e.event='completed') or (j.status='failed' and e.event='failed'))
 order by e.id desc`,
    [userId, projectId],
  );
  const jobs = rows.map((row) => ({
    id: String(row.id),
    jobId: String(row.job_id),
    event: row.event as JobNotice["event"],
    createdAt: new Date(String(row.created_at)).toISOString(),
  }));
  const warnings: BudgetNotice[] = [];
  if (projectId) {
    const [b] = await query(
      `select used_tokens,daily_tokens,used_cents,daily_cents from project_budgets
 where user_id=$1 and project_id=$2 and usage_day=(now() at time zone 'UTC')::date`,
      [userId, projectId],
    );
    if (b) {
      for (const [resource, used, limit] of [
        ["tokens", b.used_tokens, b.daily_tokens],
        ["cost", b.used_cents, b.daily_cents],
      ] as const) {
        if (Number(limit) > 0 && Number(used) * 100 >= 80 * Number(limit))
          warnings.push({ resource, percent: Math.floor((Number(used) * 100) / Number(limit)) });
      }
    }
  }
  return { jobs, warnings };
}

// Acknowledging a displayed batch cannot swallow a newer event that just arrived.
export async function acknowledgeJobs(
  query: Query,
  userId: string,
  projectId: string | null,
  ids: string[],
) {
  await query(
    `insert into job_notification_reads(event_id)
 select id from user_job_events where user_id=$1 and project_id is not distinct from $2
 and event in ('completed','failed') and id=any($3::bigint[])
 on conflict do nothing`,
    [userId, projectId, ids],
  );
}

export function pendingApprovals(messages: ChatMessage[], running: boolean) {
  const result: Array<{ id: string; label: string }> = [];
  for (const message of messages) {
    if (message.role !== "assistant" || message.failed) continue;
    if (message.mcpCalls?.some((call) => call.status === "pending"))
      result.push({ id: message.id, label: "Review tool request" });
    if (message.permissions?.some(isWaiting))
      result.push({ id: message.id, label: "Answer permission request" });
    if (running || message !== messages[messages.length - 1]) continue;
    if (message.sandboxApproval) result.push({ id: message.id, label: "Review script request" });
    if (message.awaitingBuild && message.plan?.length)
      result.push({ id: message.id, label: "Review proposed plan" });
  }
  return result;
}
