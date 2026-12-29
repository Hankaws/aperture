import { planById, type Plan } from "./plans.ts";
import { accountPlan, type SeatRow } from "./seat-plan.ts";

/**
 * The plan an account may use now: what it paid for, unless the subscription
 * has lapsed (see `effectivePlan`), or a paid seat in a team (`accountPlan`).
 * Every server check of a plan's limits reads it here rather than
 * `user_settings.plan` directly.
 */
export async function planFor(userId: string): Promise<Plan> {
  const { getSql } = await import("@/lib/db");
  const { spendOwnerId } = await import("@/lib/auth/visitor");
  const sql = await getSql();
  const payer = spendOwnerId(userId);
  const rows = await sql<SeatRow>`
    select plan, billing_subscription_id, billing_status, billing_period_end, billing_cancel_at,
           billing_past_due_since, billing_org_id
    from user_settings where user_id = ${payer}
  `;
  return planById(await accountPlan(sql.query.bind(sql), payer, rows[0]));
}
