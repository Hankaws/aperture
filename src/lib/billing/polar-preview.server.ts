import type { PGlite } from "@electric-sql/pglite";
import type { polarSandbox } from "./polar.server.ts";
import { effectivePlan, type BillingRow } from "./subscription.ts";

type Sandbox = ReturnType<typeof polarSandbox>;
type Account = Required<Parameters<Sandbox["subscriptionEvent"]>[2]>;

// This dedicated PGlite database holds simulated access only. Never use the app database.
export async function polarPreview(db: PGlite, api: Sandbox) {
  await db.exec(`
    create schema if not exists polar_preview;
    create table if not exists polar_preview.polar_deliveries (
      delivery text primary key
    );
    alter table polar_preview.polar_deliveries add column if not exists subscription text;
    create table if not exists polar_preview.polar_access (
      owner text primary key, customer text unique not null,
      checkout text unique not null, subscription text unique not null,
      plan text not null, status text not null, observed timestamptz not null,
      period_end timestamptz, cancel_at timestamptz, past_due_since timestamptz
    );
  `);
  return {
    async receive(headers: Headers, raw: string, account: Account) {
      const event = await api.subscriptionEvent(headers, raw, account, async (delivery) => {
        const { rows } = await db.query<{ subscription: string | null; matches: boolean }>(
          `
          select d.subscription, (a.owner=$2 and a.customer=$3 and a.checkout=$4
            and a.subscription=$5 and a.plan=$6) as matches
          from polar_preview.polar_deliveries d left join polar_preview.polar_access a
            on a.subscription=d.subscription where d.delivery=$1`,
          [
            delivery,
            account.userId,
            account.customerId,
            account.checkoutId,
            account.subscriptionId,
            account.plan,
          ],
        );
        const receipt = rows[0];
        // Receipts from earlier previews have no subscription. Verify them remotely.
        if (!receipt?.subscription) return false;
        if (!receipt.matches) throw new Error("Conflicting sandbox delivery.");
        return true;
      });
      if (!event) return "ignored";
      if (event.duplicate) return "duplicate";
      const { delivery, change: c } = event;
      return db.transaction(async (tx) => {
        const receipt = await tx.query(
          "insert into polar_preview.polar_deliveries (delivery,subscription) values ($1,$2) on conflict do nothing returning delivery",
          [delivery, c.subscriptionId],
        );
        if (!receipt.rows.length) return "duplicate";
        // Preserve sub-millisecond ordering at the database. At equal timestamps a revocation wins.
        const write = await tx.query(
          `
          insert into polar_preview.polar_access as a
            (owner,customer,checkout,subscription,plan,status,observed,period_end,cancel_at,past_due_since)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9,case when $6::text='past_due' then $7::timestamptz end)
          on conflict (owner) do update set
            status=excluded.status, observed=excluded.observed,
            period_end=excluded.period_end, cancel_at=excluded.cancel_at,
            past_due_since=case when excluded.status='past_due'
              then coalesce(a.past_due_since,excluded.observed) end
          where a.subscription=excluded.subscription and a.customer=excluded.customer
            and a.checkout=excluded.checkout and a.plan=excluded.plan
            and (a.observed < excluded.observed or
              (a.observed = excluded.observed and excluded.status in ('canceled','unpaid')
                and a.status not in ('canceled','unpaid')))
          returning owner`,
          [
            c.userId,
            c.customerId,
            account.checkoutId,
            c.subscriptionId,
            c.plan,
            c.status,
            c.occurredAt,
            c.periodEnd,
            c.cancelAt,
          ],
        );
        if (write.rows.length) return "applied";
        const same = await tx.query(
          `select 1 from polar_preview.polar_access
          where owner=$1 and customer=$2 and checkout=$3 and subscription=$4 and plan=$5`,
          [c.userId, c.customerId, account.checkoutId, c.subscriptionId, c.plan],
        );
        if (!same.rows.length) throw new Error("Conflicting sandbox subscription.");
        return "stale";
      });
    },
    async plan(userId: string, now = Date.now()) {
      const { rows } = await db.query<BillingRow>(
        `select plan,subscription as billing_subscription_id,
        status as billing_status,period_end as billing_period_end,cancel_at as billing_cancel_at,
        past_due_since as billing_past_due_since from polar_preview.polar_access where owner=$1`,
        [userId],
      );
      return effectivePlan(rows[0], now);
    },
  };
}
