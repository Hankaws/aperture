import { planById } from "./plans.ts";
import type { PaidPlan, BillingPeriod } from "./subscription.ts";

type Database = { query<T>(text: string, params: unknown[]): Promise<T[]> };
type Claim = { userId: string; operationId: string; plan: PaidPlan };

export function foundingOffer(plan: PaidPlan, period: BillingPeriod, price: string) {
  const terms = planById(plan);
  if (terms.foundingMonthly == null) return null;
  if (
    period !== "monthly" ||
    terms.foundingLimit !== 50 ||
    terms.foundingLockMonths !== 12 ||
    !price ||
    terms.foundingMonthly <= 0 ||
    terms.foundingMonthly >= terms.monthly
  )
    throw new Error("Founding checkout requires a verified monthly offer.");
  return {
    listCents: String(terms.monthly * 100),
    discount: {
      description: "Aperture founding " + terms.name,
      type: "flat_per_seat" as const,
      amount: String((terms.monthly - terms.foundingMonthly) * 100),
      recur: true,
      maximum_recurring_intervals: terms.foundingLockMonths,
      restrict_to: [price],
    },
  };
}
export type Offer = NonNullable<ReturnType<typeof foundingOffer>>;

type Price = {
  id?: string;
  billing_cycle?: { interval?: string; frequency?: number } | null;
  unit_price?: { currency_code?: string; amount?: string };
  trial_period?: unknown;
  unit_price_overrides?: unknown[];
  status?: string;
};
export function verifyFoundingPrice(price: Price, offer: Offer) {
  if (
    price.id !== offer.discount.restrict_to[0] ||
    price.status !== "active" ||
    price.billing_cycle?.interval !== "month" ||
    price.billing_cycle.frequency !== 1 ||
    price.unit_price?.currency_code !== "USD" ||
    price.unit_price.amount !== offer.listCents ||
    price.trial_period != null ||
    price.unit_price_overrides?.length
  )
    throw new Error("The founding price could not be verified. Checkout is paused.");
}

// The account operation lock serializes this account. SKIP LOCKED lets other
// customers claim different slots. Never silently substitute a list price.
export async function reserveFounding(db: Database, claim: Claim) {
  const rows = await db.query<{ slot: number }>(
    `update founding_slots set user_id=$1,operation_id=$2
 where plan=$3 and slot=(select slot from founding_slots where plan=$3 and operation_id is null
 order by slot limit 1 for update skip locked)
 and operation_id is null
 and exists(select 1 from user_settings where user_id=$1 and billing_operation_id::text=$2)
 and not exists(select 1 from founding_slots where plan=$3 and user_id=$1)
 returning slot`,
    [claim.userId, claim.operationId, claim.plan],
  );
  if (rows.length !== 1)
    throw new Error("No founding place is available for this account. No checkout was created.");
}

export async function attachFounding(db: Database, claim: Claim, txn: string) {
  const rows = await db.query(
    `update founding_slots set checkout_id=$4
 where user_id=$1 and operation_id=$2 and plan=$3 and checkout_id is null returning slot`,
    [claim.userId, claim.operationId, claim.plan, txn],
  );
  if (rows.length !== 1)
    throw new Error("Could not confirm the founding reservation. Contact support.");
}

// Only after Paddle confirmed cancellation of this exact owned checkout.
// Completed transactions retain their place even after a subscription ends.
export async function releaseCanceledFounding(db: Database, userId: string, txn: string) {
  await db.query(
    `update founding_slots set user_id=null,operation_id=null,checkout_id=null
 where user_id=$1 and checkout_id=$2`,
    [userId, txn],
  );
}
export async function hasFoundingCheckout(
  db: Database,
  userId: string,
  plan: PaidPlan,
  txn: string,
) {
  const rows = await db.query(
    "select slot from founding_slots where user_id=$1 and plan=$2 and checkout_id=$3",
    [userId, plan, txn],
  );
  return rows.length === 1;
}

type Transaction = {
  currency_code?: string;
  items?: { price?: { id?: string }; quantity?: number }[];
  discount?: Partial<Omit<Offer["discount"], "type">> & { type?: string; currency_code?: string };
  details?: { totals?: { discount?: string } };
};
export function verifyDiscount(data: Transaction, offer: Offer) {
  const d = data.discount;
  const expected = offer.discount;
  if (
    data.currency_code !== "USD" ||
    data.items?.length !== 1 ||
    data.items[0]?.price?.id !== expected.restrict_to[0] ||
    data.items[0]?.quantity !== 1 ||
    d?.type !== expected.type ||
    d.amount !== expected.amount ||
    d.currency_code !== "USD" ||
    d.recur !== true ||
    d.maximum_recurring_intervals !== expected.maximum_recurring_intervals ||
    d.restrict_to?.length !== 1 ||
    d.restrict_to[0] !== expected.restrict_to[0] ||
    data.details?.totals?.discount !== expected.amount
  )
    throw new Error("The payment provider did not confirm the promised founding discount.");
}

/** Only aggregate counts and the caller's current transaction can leave the server. */
export async function foundingInventory(db: Database, owner: string | null) {
  const rows = await db.query<{ plan: PaidPlan; available: number; pending: string | null }>(
    `select f.plan,count(*) filter(where f.operation_id is null)::int as available,
 max(f.checkout_id) filter(where f.user_id=$1 and f.checkout_id=u.billing_checkout_txn
 and (u.billing_subscription_id is null or u.billing_status='canceled')) as pending
 from founding_slots f left join user_settings u on u.user_id=$1
 group by f.plan`,
    [owner],
  );
  const read = (plan: PaidPlan) => {
    const row = rows.find((r) => r.plan === plan);
    if (!row) throw new Error("Founding availability is unavailable.");
    return { available: row.available, pending: row.pending };
  };
  return { pro: read("pro"), team: read("team") };
}

export async function abandonFounding(
  db: Database,
  owner: string,
  txn: string,
  cancel: () => Promise<void>,
) {
  const inventory = await foundingInventory(db, owner);
  if (inventory.pro.pending !== txn && inventory.team.pending !== txn)
    throw new Error("This checkout has changed. Refresh your plan before trying again.");
  await cancel();
  await releaseCanceledFounding(db, owner, txn);
}
