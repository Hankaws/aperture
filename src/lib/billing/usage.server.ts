/**
 * Phase 7.5: billing usage view (server-side, read-only).
 *
 * Reads the same server-side entitlements the hosted gates enforce
 * (`entitlementsFor`) and returns what the signed-in account may see about
 * its own deployment mode, plan, sandbox runs against the monthly quota, and
 * live background jobs against the concurrency cap.
 *
 * - Self-hosted / open-source mode reports the deployment as self-hosted and
 *   never offers commercial entry points.
 * - The upgrade entry point is offered only when hosted Polar commercial sales
 *   are explicitly enabled (`commercialSalesEnabled`), so it stays hidden while
 *   sales flags are off. The customer portal stays open to whoever has a
 *   billing customer: turning sales off must not keep them from cancelling.
 * - The view never includes Polar tokens, webhook secrets, customer or
 *   subscription ids, or raw provider payloads.
 * - Lookup failures fail closed as `usage_unavailable`.
 */
import { ANONYMOUS_POOL_ID, isVisitorUserId } from "../auth/visitor.ts";
import type { Sql } from "../db.ts";
import {
  activeBillingProvider,
  commercialSalesEnabled,
  deploymentMode,
  type CapabilityDecision,
  type DeploymentMode,
  type EntitlementSnapshot,
} from "./entitlements.ts";
import type { PlanId } from "./plans.ts";
import { isTeamRole, type TeamOrgRole } from "./team-roles.ts";

export type BillingUsageFailure = {
  ok: false;
  code: "account_unavailable" | "usage_unavailable";
  error: string;
};

export type UsageMeter = {
  used: number;
  cap: number;
  remaining: number;
  allowed: boolean;
};

export type BillingUsageView = {
  deployment: DeploymentMode;
  plan: PlanId;
  planName: string;
  signedIn: boolean;
  sandbox: UsageMeter;
  backgroundJobs: UsageMeter;
  hostedPrChecks: boolean;
  orgBilling: boolean;
  /** Hosted Polar commercial sales are explicitly enabled on this deployment. */
  salesEnabled: boolean;
  /** Show an upgrade entry point (sales on, and nothing is paid for yet: Polar's page changes a plan). */
  upgradeAvailable: boolean;
  /** Show the customer portal entry point (the account has a billing customer at Polar). */
  portalAvailable: boolean;
  /** Team org summary for a member, only on hosted deployments. */
  team: { seats: number; assignedSeats: number; role: TeamOrgRole } | null;
};

export type BillingUsageResult = { ok: true; usage: BillingUsageView } | BillingUsageFailure;

export type BillingUsageDeps = {
  env?: Record<string, string | undefined>;
  sql?: Sql;
  now?: () => Date;
  loadSnapshot?: (
    userId: string,
    env: Record<string, string | undefined>,
  ) => Promise<EntitlementSnapshot>;
};

function meter(decision: CapabilityDecision | undefined): UsageMeter {
  const quota = decision?.quota;
  const cap = quota ? Math.max(0, quota.cap) : 0;
  const used = quota ? Math.max(0, quota.used) : 0;
  return {
    used,
    cap,
    remaining: Math.max(0, cap - used),
    allowed: Boolean(decision?.allowed),
  };
}

function asInt(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

export async function loadBillingUsage(
  userId: string,
  deps: BillingUsageDeps = {},
): Promise<BillingUsageResult> {
  const env = deps.env ?? process.env;
  try {
    const { spendOwnerId } = await import("../auth/visitor.ts");
    const sql = deps.sql ?? (await (await import("../db.ts")).getSql());
    const payer = spendOwnerId(userId);

    const [fence] = await sql<{ deleted: boolean }>`
      select aperture_account_deleted(${payer}) as deleted
    `;
    if (fence?.deleted) {
      return { ok: false, code: "account_unavailable", error: "This account is not available." };
    }

    const snapshot = deps.loadSnapshot
      ? await deps.loadSnapshot(userId, env)
      : await (
          await import("./entitlements.server.ts")
        ).entitlementsFor(userId, env, (deps.now ?? (() => new Date()))(), sql);

    const deployment = deploymentMode(env);
    const signedIn =
      env.VITE_AUTH_ENABLED?.trim() !== "false" &&
      Boolean(userId) &&
      userId !== ANONYMOUS_POOL_ID &&
      !isVisitorUserId(userId);
    const salesEnabled = signedIn && commercialSalesEnabled(env);

    const rows = await sql<{
      billing_customer_id: string | null;
      billing_operation_kind: string | null;
    }>`
      select billing_customer_id, billing_operation_kind
        from user_settings where user_id = ${payer}
    `;
    if (rows[0]?.billing_operation_kind === "delete") {
      return { ok: false, code: "account_unavailable", error: "This account is not available." };
    }
    const hasCustomer = Boolean(rows[0]?.billing_customer_id);

    let team: BillingUsageView["team"] = null;
    if (deployment === "hosted" && signedIn) {
      const membership = await sql<{ org_id: string; role: string; seats: unknown }>`
        select m.org_id, m.role, o.seats
          from billing_org_members m
          join billing_orgs o on o.id = m.org_id
         where m.user_id = ${userId}
      `;
      const m = membership[0];
      if (m && isTeamRole(m.role)) {
        const assigned = await sql<{ n: unknown }>`
          select count(*)::int as n from billing_org_members where org_id = ${m.org_id}
        `;
        team = {
          seats: Math.max(1, asInt(m.seats, 1)),
          assignedSeats: asInt(assigned[0]?.n, 0),
          role: m.role,
        };
      }
    }

    const { planById } = await import("./plans.ts");
    return {
      ok: true,
      usage: {
        deployment,
        plan: snapshot.plan,
        planName: planById(snapshot.plan).name,
        signedIn,
        sandbox: meter(snapshot.capabilities.sandbox_runs),
        backgroundJobs: meter(snapshot.capabilities.concurrent_background_jobs),
        hostedPrChecks: Boolean(snapshot.capabilities.hosted_pr_checks?.allowed),
        orgBilling: Boolean(snapshot.capabilities.org_billing?.allowed),
        salesEnabled,
        upgradeAvailable: salesEnabled && snapshot.plan === "hobby",
        portalAvailable:
          signedIn &&
          hasCustomer &&
          deployment === "hosted" &&
          activeBillingProvider(env) === "polar",
        team,
      },
    };
  } catch {
    return {
      ok: false,
      code: "usage_unavailable",
      error: "Could not load usage for this account right now. Try again in a moment.",
    };
  }
}
