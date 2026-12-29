/**
 * The plan of an account that holds a seat in a team. The team's owner pays for the seats, so the
 * owner's plan is the one that counts, and only for as many people as are paid for: the owner
 * first, then the others in the order they joined.
 */
import type { PlanId } from "./plans.ts";
import { effectivePlan, type BillingRow } from "./subscription.ts";

export type SeatRow = BillingRow & { billing_org_id?: string | null };

export type SeatQuery = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

const SEAT = `
  select o.seats, owner.plan, owner.billing_subscription_id, owner.billing_status,
         owner.billing_period_end, owner.billing_cancel_at, owner.billing_past_due_since,
         (select count(*)::int from billing_org_members earlier
           where earlier.org_id = mine.org_id
             and (earlier.role <> 'owner', earlier.created_at, earlier.user_id)
               < (mine.role <> 'owner', mine.created_at, mine.user_id)) as ahead
    from billing_org_members mine
    join billing_orgs o on o.id = mine.org_id
    join billing_org_members payer on payer.org_id = mine.org_id and payer.role = 'owner'
    join user_settings owner on owner.user_id = payer.user_id
   where mine.user_id = $1 and mine.org_id = $2`;

/**
 * The plan an account may use at `now`. What somebody pays for themselves comes first, so nobody
 * else can change it by giving them a seat. `row` is the account's own `user_settings`.
 */
export async function accountPlan(
  query: SeatQuery,
  userId: string,
  row: SeatRow | null | undefined,
  now = Date.now(),
): Promise<PlanId> {
  const own = effectivePlan(row, now);
  if (own !== "hobby" || !row?.billing_org_id) return own;
  const [seat] = await query(SEAT, [userId, row.billing_org_id]);
  if (!seat || Number(seat.ahead) >= Number(seat.seats)) return own;
  return effectivePlan(seat as BillingRow, now) === "team" ? "team" : own;
}
