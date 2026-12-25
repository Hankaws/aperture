import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { projectIdInput, scheduleActionInput, scheduleCreateInput } from "@/lib/security/inputs";
import { openText, sealText } from "@/lib/security/at-rest";
import { operatorCredentialFloor } from "@/lib/security/credential-floor";
import { isVisitorUserId } from "@/lib/auth/visitor";

export const listSchedules = createServerFn({ method: "POST" })
  .validator(projectIdInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      instruction: string;
      every_minutes: number;
      next_run: string;
      last_run: string | null;
      enabled: boolean;
      allowed: boolean;
    }>`
 select id,instruction,every_minutes,next_run,last_run,enabled,schedule_allowed(user_id,project_id,id,${operatorCredentialFloor()}::timestamptz) as allowed
 from project_schedules where user_id=${context.userId} and project_id=${data.projectId} order by next_run,id`;
    return {
      configured: (process.env.APERTURE_SCHEDULE_SECRET?.length ?? 0) >= 32,
      tasks: rows.map((r) => ({
        id: r.id,
        instruction: openText(r.instruction),
        minutes: r.every_minutes,
        next: new Date(r.next_run).toISOString(),
        last: r.last_run ? new Date(r.last_run).toISOString() : null,
        enabled: r.enabled,
        allowed: r.allowed,
      })),
    };
  });

export const createSchedule = createServerFn({ method: "POST" })
  .validator(scheduleCreateInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const { planFor } = await import("@/lib/billing/plan.server");
    const { redactSecrets } = await import("@/lib/security/redact");
    if (isVisitorUserId(context.userId)) throw new Error("Sign in to create a schedule.");
    const { overLimit } = await import("@/lib/security/rate-limit");
    const busy = await overLimit("save", context.userId);
    if (busy) throw new Error(busy);
    if ((process.env.APERTURE_SCHEDULE_SECRET?.length ?? 0) < 32)
      throw new Error("Scheduler is not configured.");
    if ((await planFor(context.userId)).backgroundJobs <= 0)
      throw new Error("Background jobs are not available on this plan.");
    if (Date.parse(data.firstRun) <= Date.now()) throw new Error("Choose a future start time.");
    const sql = await getSql();
    const rows =
      await sql`insert into project_schedules(id,user_id,project_id,instruction,every_minutes,next_run)
 select ${crypto.randomUUID()},p.user_id,p.id,${sealText(redactSecrets(data.instruction))},${data.everyMinutes},${data.firstRun}::timestamptz
 from user_projects p where p.user_id=${context.userId} and p.id=${data.projectId}
 and (select count(*) from project_schedules where user_id=p.user_id and project_id=p.id)<20 returning id`;
    if (!rows.length) throw new Error("Project unavailable or 20 schedules already saved.");
    return { ok: true };
  });

export const changeSchedule = createServerFn({ method: "POST" })
  .validator(scheduleActionInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const owner = context.userId;
    // A resumed task starts a new interval. Cancel pending copies in the same statement.
    const rows = await sql`with changed as (
 update project_schedules set enabled=${data.action === "resume"},
 next_run=case when ${data.action === "resume"} then now()+make_interval(mins=>every_minutes) else next_run end
 where id=${data.id} and user_id=${owner} and project_id=${data.projectId} and ${data.action !== "delete"} returning id
 ), removed as (
 delete from project_schedules where id=${data.id} and user_id=${owner} and project_id=${data.projectId} and ${data.action === "delete"} returning id
 ), touched as (select id from changed union all select id from removed),
 stopped as (
 update user_jobs set status='stopped',finished_at=now(),error=${sealText("Schedule paused or deleted.")}
 where user_id=${owner} and project_id=${data.projectId} and schedule_id in(select id from touched)
 and status in ('queued','paused') and ${data.action !== "resume"} returning id
 ) select id from touched`;
    if (!rows.length) throw new Error("Schedule not found.");
    return { ok: true };
  });
