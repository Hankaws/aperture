/**
 * Phase 7.4: server-side entitlement enforcement at hosted execution and
 * enqueue boundaries.
 *
 * In self-hosted / open-source mode (the default) every check here answers
 * "allowed" without touching the database, so every MIT open-source capability
 * behaves exactly as before. Only when the deployment explicitly sets
 * `APERTURE_DEPLOYMENT_MODE=hosted` does it load the account's server-side
 * entitlements (`entitlementsFor`) and decide:
 *
 * - hosted PR checks (`hosted_pr_checks`): Pro or Team.
 * - server Node sandbox runs (`sandbox_runs`): plan allowance and monthly quota.
 * - concurrent background jobs (`concurrent_background_jobs`): the plan's
 *   concurrency cap, checked before a job is queued or retried.
 *
 * It fails closed in hosted mode: a deleted or deleting account, or an
 * entitlement lookup that fails, refuses the work. Refusals are typed and
 * user-safe; they never carry billing provider, database, or internal details.
 */
import {
  deploymentMode,
  type CapabilityDecision,
  type EntitlementSnapshot,
} from "./entitlements.ts";
import type { Sql } from "@/lib/db";

export type HostedCapability = "hosted_pr_checks" | "sandbox_runs" | "concurrent_background_jobs";

export type HostedRefusalCode =
  | "entitlement_required"
  | "quota_exceeded"
  | "concurrency_limit_reached"
  | "account_unavailable"
  | "entitlement_unavailable";

export type HostedEntitlementRefusal = {
  ok: false;
  code: HostedRefusalCode;
  capability: HostedCapability;
  /** HTTP status a route would answer with: 403 plan, 429 quota, 503 unavailable. */
  status: 403 | 429 | 503;
  /** Safe to show the person. */
  error: string;
  requiredPlan?: "pro" | "team";
};

export type HostedEntitlementResult = { ok: true; enforced: boolean } | HostedEntitlementRefusal;

export type HostedEnforcementDeps = {
  env?: Record<string, string | undefined>;
  /** Loads the account's entitlement snapshot. Defaults to `entitlementsFor`. */
  loadSnapshot?: (
    userId: string,
    env: Record<string, string | undefined>,
  ) => Promise<EntitlementSnapshot>;
  /** True when the account is deleted or being deleted. */
  accountBlocked?: (userId: string) => Promise<boolean>;
  /** The database the caller is working on. Defaults to the server's database. */
  database?: Sql;
};

async function sqlFor(deps: HostedEnforcementDeps): Promise<Sql> {
  return deps.database ?? (await (await import("../db.ts")).getSql());
}

async function defaultAccountBlocked(sql: Sql, userId: string): Promise<boolean> {
  const [row] = await sql<{ deleted: boolean; deleting: boolean }>`
    select aperture_account_deleted(${userId}) as deleted,
           exists (
             select 1 from user_settings
              where user_id = ${userId} and billing_operation_kind = 'delete'
           ) as deleting
  `;
  return row?.deleted === true || row?.deleting === true;
}

function planName(plan: "pro" | "team" | undefined): string {
  return plan === "team" ? "Team" : "Pro";
}

function refusalFor(
  capability: HostedCapability,
  decision: CapabilityDecision,
): HostedEntitlementRefusal {
  if (decision.reason === "quota_exceeded") {
    if (capability === "concurrent_background_jobs") {
      const cap = decision.quota?.cap ?? 0;
      return {
        ok: false,
        code: "concurrency_limit_reached",
        capability,
        status: 429,
        error: `Concurrent background job limit reached (${cap} of ${cap} running or queued). Wait for one to finish, or stop one.`,
      };
    }
    return {
      ok: false,
      code: "quota_exceeded",
      capability,
      status: 429,
      error:
        capability === "sandbox_runs"
          ? "Out of server sandbox runs for this month. They start again on the 1st, 00:00 UTC. Tests still run free in your browser."
          : "This month's hosted allowance is used up.",
    };
  }
  const requiredPlan =
    decision.requiredPlan ?? (capability === "concurrent_background_jobs" ? "team" : "pro");
  const error =
    capability === "hosted_pr_checks"
      ? `Hosted pull request checks need the ${planName(requiredPlan)} plan. Agent Check in your own GitHub Actions stays free.`
      : capability === "sandbox_runs"
        ? "The server sandbox is not on this plan. Tests run free in your browser, or in your own CI with Agent Check."
        : `More concurrent background jobs need the ${planName(requiredPlan)} plan.`;
  return {
    ok: false,
    code: "entitlement_required",
    capability,
    status: 403,
    error,
    requiredPlan,
  };
}

/**
 * Decide whether `userId` may start or queue hosted work of `capability`.
 * Self-hosted mode always allows, without any lookup.
 */
export async function checkHostedEntitlement(
  userId: string,
  capability: HostedCapability,
  deps: HostedEnforcementDeps = {},
): Promise<HostedEntitlementResult> {
  const env = deps.env ?? process.env;
  if (deploymentMode(env) !== "hosted") return { ok: true, enforced: false };

  try {
    const sql = deps.accountBlocked && deps.loadSnapshot ? null : await sqlFor(deps);
    const blocked = deps.accountBlocked
      ? await deps.accountBlocked(userId)
      : await defaultAccountBlocked(sql!, userId);
    if (!userId || blocked) {
      return {
        ok: false,
        code: "account_unavailable",
        capability,
        status: 403,
        error: "This account is not available.",
      };
    }
    const snapshot = deps.loadSnapshot
      ? await deps.loadSnapshot(userId, env)
      : await (
          await import("./entitlements.server.ts")
        ).entitlementsFor(userId, env, new Date(), sql ?? (await sqlFor(deps)));
    const decision = snapshot.capabilities[capability];
    if (!decision || !decision.allowed) {
      if (!decision) throw new Error("missing decision");
      return refusalFor(capability, decision);
    }
    return { ok: true, enforced: true };
  } catch {
    // Fail closed, and never echo the underlying error (it may name internals).
    return {
      ok: false,
      code: "entitlement_unavailable",
      capability,
      status: 503,
      error: "Could not confirm this account's plan right now. Try again in a moment.",
    };
  }
}

/**
 * The server-side gate for hosted pull request checks (hosted Agent Check /
 * Aperture Bot run by this deployment). Agent Check and Aperture Bot in a
 * repository's own GitHub Actions, MCP `check_change`, and public pull
 * request checks from a link are open-source and never call this.
 */
export function authorizeHostedPrCheck(
  userId: string,
  deps: HostedEnforcementDeps = {},
): Promise<HostedEntitlementResult> {
  return checkHostedEntitlement(userId, "hosted_pr_checks", deps);
}

/** Gate in front of a server Node sandbox run. */
export function authorizeSandboxRun(
  userId: string,
  deps: HostedEnforcementDeps = {},
): Promise<HostedEntitlementResult> {
  return checkHostedEntitlement(userId, "sandbox_runs", deps);
}

/** Gate before a background job is queued or retried. */
export function authorizeBackgroundJobStart(
  userId: string,
  deps: HostedEnforcementDeps = {},
): Promise<HostedEntitlementResult> {
  return checkHostedEntitlement(userId, "concurrent_background_jobs", deps);
}
