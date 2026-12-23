import { ANONYMOUS_POOL_ID, isVisitorUserId } from "../auth/visitor.ts";
import { planById } from "./plans.ts";

export function founderAllowed(
  userId: string,
  configured: string | undefined,
  enabled: string | undefined,
) {
  return (
    enabled?.trim() === "true" &&
    Boolean(userId.trim()) &&
    userId !== ANONYMOUS_POOL_ID &&
    !isVisitorUserId(userId) &&
    userId === configured?.trim()
  );
}

type Summary = {
  plan: "pro" | "team";
  active: number;
  seats: number;
  discounted: number;
  due: number;
  ending: number;
  excluded: number;
  available: number;
  pending: number;
  idle: number;
  review: number;
  capacity: number;
  stalled: number;
  duplicates: number;
};

type Database = { query<T>(sql: string, params: unknown[]): Promise<T[]> };

export const paidCohort = ` with subscriptions as (
   select u.user_id,u.plan,u.billing_subscription_id,u.billing_status,u.billing_cancel_at,
     u.billing_interval,u.billing_period_end,u.billing_org_id,count(*) over(partition by billing_subscription_id) as copies
   from user_settings u where billing_subscription_id is not null
 ), paid as (
   select s.user_id,s.plan,s.billing_status,s.billing_cancel_at,
     (s.billing_status='active' and s.billing_interval='monthly' and s.billing_cancel_at is null
       and s.billing_period_end>now()) is true as counted,
     case when s.plan='team' then greatest(coalesce(o.seats,1),1) else 1 end as units,
     exists(select 1 from founding_slots f where f.user_id=s.user_id and f.plan=s.plan
       and f.checkout_id is not null) as possible_discount
   from subscriptions s left join billing_orgs o on o.id=s.billing_org_id
   where copies=1 and s.plan in ('pro','team')
 )`;

// A single snapshot. Never return owner, checkout or provider identifiers.
export async function founderSnapshot(db: Database) {
  const rows = await db.query<Summary>(
    `
 ${paidCohort}, reservations as (
   select f.plan,f.operation_id is null as free,
     (f.checkout_id=u.billing_checkout_txn and (u.billing_subscription_id is null or u.billing_status='canceled')
       and u.billing_checkout_at is not null) is true as awaiting,
     u.billing_checkout_at<=now()-interval '24 hours' as aged,
     f.user_id is not null and (f.checkout_id is null or
       (f.checkout_id is distinct from u.billing_checkout_txn and u.billing_subscription_id is null)
       or (f.checkout_id=u.billing_checkout_txn and u.billing_checkout_at is null and u.billing_subscription_id is null)) as uncertain
   from founding_slots f left join user_settings u on u.user_id=f.user_id
 ), inventory as (
   select plan,count(*)::int capacity,count(*) filter(where free)::int available,
    count(*) filter(where awaiting)::int pending,count(*) filter(where awaiting and aged)::int idle,
    count(*) filter(where uncertain)::int review from reservations group by plan
 )
 select i.*,count(*) filter(where counted)::int active,
 coalesce(sum(units) filter(where counted),0)::int seats,
 coalesce(sum(units) filter(where counted and possible_discount),0)::int discounted,
 count(*) filter(where billing_status='past_due')::int due,
 count(*) filter(where billing_status='active' and billing_cancel_at is not null)::int ending,
 count(*) filter(where billing_status='active' and billing_cancel_at is null and not counted)::int excluded,
 (select count(*)::int from user_settings where billing_operation_id is not null and
   (billing_operation_started_at is null or billing_operation_started_at<=now()-interval '15 minutes')) stalled,
 (select count(distinct billing_subscription_id)::int from subscriptions where copies>1) duplicates
 from inventory i left join paid p on p.plan=i.plan
 group by i.plan,i.capacity,i.available,i.pending,i.idle,i.review order by i.plan`,
    [],
  );
  if (rows.length !== 2) throw new Error("Incomplete founding inventory");
  const plans = rows.map((row) => {
    const terms = planById(row.plan);
    const upper = row.seats * terms.monthly;
    return {
      plan: row.plan,
      active: row.active,
      seats: row.seats,
      due: row.due,
      ending: row.ending,
      excluded: row.excluded,
      available: row.available,
      pending: row.pending,
      idle: row.idle,
      review: row.review,
      capacity: row.capacity,
      name: terms.name,
      upper,
      lower: upper - row.discounted * (terms.monthly - (terms.foundingMonthly ?? terms.monthly)),
    };
  });
  return {
    plans,
    stalled: rows[0]!.stalled,
    duplicates: rows[0]!.duplicates,
    asOf: new Date().toISOString(),
  };
}
