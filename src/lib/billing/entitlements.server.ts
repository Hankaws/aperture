/**
 * Server-side entitlement loader and guard backed by PostgreSQL/PGlite.
 * Reads the plan the account may use (via `accountPlan`), monthly/daily usage
 * counters, sandbox org quota, and active background jobs under the account's
 * spend owner ID so entitlements are always enforced server-side.
 */
import {
  assertCapability,
  deploymentMode,
  resolveEntitlements,
  type CapabilityDecision,
  type CapabilityId,
  type EntitlementSnapshot,
} from "./entitlements.ts";
import { accountPlan, type SeatRow } from "./seat-plan.ts";
import { runPeriod } from "./subscription.ts";
import { loadSandboxQuota } from "../sandbox/quota.ts";
import type { Sql } from "@/lib/db";

type UsageSettingsRow = SeatRow & {
  hosted_used: number | string | null;
  usage_month: string | null;
  tab_used: number | string | null;
  tab_day: string | null;
};

function utcMonth(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function utcDay(now: Date): string {
  return `${utcMonth(now)}-${String(now.getUTCDate()).padStart(2, "0")}`;
}

function asInt(value: number | string | null | undefined): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n > 0 ? Math.trunc(n) : 0;
}

/**
 * Load the full server-side entitlement snapshot for `userId`.
 * Scoped strictly to `spendOwnerId(userId)` (own account for signed-in users,
 * shared pool for anonymous visitors).
 */
export async function entitlementsFor(
  userId: string,
  env: Record<string, string | undefined> = process.env,
  now = new Date(),
  database?: Sql,
): Promise<EntitlementSnapshot> {
  const { spendOwnerId } = await import("../auth/visitor.ts");
  const sql = database ?? (await (await import("../db.ts")).getSql());
  const payer = spendOwnerId(userId);
  const month = utcMonth(now);
  const day = utcDay(now);

  const [settingsRows, jobRows] = await Promise.all([
    sql<UsageSettingsRow>`
      select plan, billing_subscription_id, billing_status, billing_period_end,
             billing_cancel_at, billing_past_due_since, billing_org_id,
             hosted_used, usage_month, tab_used, tab_day
        from user_settings
       where user_id = ${payer}
    `,
    sql<{ count: string | number }>`
      select count(*)::int as count
        from user_jobs
       where user_id = ${payer}
         and status in ('queued', 'running')
    `,
  ]);

  const row = settingsRows[0];
  const query = sql.query.bind(sql);
  const planId = await accountPlan(query, payer, row, now.getTime());
  const sandbox = await loadSandboxQuota(query, payer, planId, runPeriod(now));

  return resolveEntitlements({
    plan: planId,
    deployment: deploymentMode(env),
    usage: {
      hostedTurnsUsed: row?.usage_month === month ? asInt(row.hosted_used) : 0,
      tabUsed: row?.tab_day === day ? asInt(row.tab_used) : 0,
      sandboxUsed: sandbox.used,
      sandboxCap: sandbox.cap,
      activeBackgroundJobs: asInt(jobRows[0]?.count),
    },
  });
}

/**
 * Enforce a single capability server-side for `userId`.
 * Throws `EntitlementError` (HTTP 403 for plan required, 429 for quota exceeded).
 */
export async function requireEntitlement(
  userId: string,
  capability: CapabilityId,
  env: Record<string, string | undefined> = process.env,
): Promise<CapabilityDecision> {
  const snapshot = await entitlementsFor(userId, env);
  return assertCapability(snapshot, capability);
}
