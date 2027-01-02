/**
 * Open-source vs hosted commercial deployment boundary and server-side
 * capability entitlements.
 *
 * Non-negotiable invariant: every MIT open-source capability (core editor,
 * BYOK/local models, browser tests, self-run Agent Check & MCP check_change,
 * single background job on the user's own key, project zip export, and basic
 * verification/safety) stays allowed on every plan and deployment mode.
 * Commercial entitlements only govern hosted infrastructure, metered server
 * sandboxes, hosted PR checks, multi-job concurrency, and team org billing.
 */
import { planById, type Plan, type PlanId } from "./plans.ts";
export type DeploymentMode = "self-hosted" | "hosted";

/**
 * Determine whether this deployment runs in open-source self-hosted mode
 * (default) or commercial hosted mode.
 */
export function deploymentMode(env: Record<string, string | undefined>): DeploymentMode {
  return env.APERTURE_DEPLOYMENT_MODE?.trim().toLowerCase() === "hosted" ? "hosted" : "self-hosted";
}

/**
 * Capabilities guaranteed by the MIT open-source foundation.
 * Never paywalled, never degraded on Hobby or after a subscription lapses.
 */
export const OPEN_SOURCE_CAPABILITIES = [
  "editor_core",
  "byok_models",
  "local_models",
  "browser_tests",
  "ci_agent_check",
  "background_job_single",
  "project_export",
  "basic_verification",
] as const;

/**
 * Capabilities that consume hosted commercial infrastructure or team org
 * features and are enforced server-side against the effective plan and quotas.
 */
export const COMMERCIAL_CAPABILITIES = [
  "hosted_turns",
  "hosted_tab",
  "hosted_pr_checks",
  "sandbox_runs",
  "concurrent_background_jobs",
  "org_billing",
] as const;

export type OpenSourceCapability = (typeof OPEN_SOURCE_CAPABILITIES)[number];
export type CommercialCapability = (typeof COMMERCIAL_CAPABILITIES)[number];
export type CapabilityId = OpenSourceCapability | CommercialCapability;

export type EntitlementReason =
  "open_source" | "plan_included" | "plan_required" | "quota_exceeded";

export type QuotaSnapshot = {
  cap: number;
  used: number;
  remaining: number;
  period: "month" | "day" | "concurrent";
};

export type CapabilityDecision = {
  allowed: boolean;
  tier: "open-source" | "commercial";
  reason: EntitlementReason;
  requiredPlan?: "pro" | "team";
  quota?: QuotaSnapshot;
};

export type EntitlementUsage = {
  hostedTurnsUsed?: number;
  tabUsed?: number;
  sandboxUsed?: number;
  /** Effective sandbox cap (e.g. org seats * plan.sandboxRuns). Falls back to plan.sandboxRuns. */
  sandboxCap?: number;
  activeBackgroundJobs?: number;
};

export type EntitlementSnapshot = {
  plan: PlanId;
  deployment: DeploymentMode;
  isPaid: boolean;
  capabilities: Record<CapabilityId, CapabilityDecision>;
};

function nonNegativeInt(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return 0;
  return Math.trunc(value);
}

function quotaDecision(
  cap: number,
  used: number,
  period: QuotaSnapshot["period"],
  requiredPlan: "pro" | "team",
): CapabilityDecision {
  const safeCap = nonNegativeInt(cap);
  const safeUsed = nonNegativeInt(used);
  const remaining = Math.max(0, safeCap - safeUsed);
  const quota: QuotaSnapshot = { cap: safeCap, used: safeUsed, remaining, period };
  if (safeCap <= 0) {
    return { allowed: false, tier: "commercial", reason: "plan_required", requiredPlan, quota };
  }
  if (remaining <= 0) {
    return { allowed: false, tier: "commercial", reason: "quota_exceeded", requiredPlan, quota };
  }
  return { allowed: true, tier: "commercial", reason: "plan_included", quota };
}

/**
 * Resolve every open-source and commercial capability for an account's
 * effective plan and current usage counters.
 */
export function resolveEntitlements(input: {
  plan: Plan | PlanId;
  deployment: DeploymentMode;
  usage?: EntitlementUsage;
}): EntitlementSnapshot {
  // Imported rows, caller-provided limits and old plan objects cannot enable hosted services.
  const plan = planById("hobby");
  const usage = input.usage ?? {};
  const isPaid = false;

  const capabilities: Record<CapabilityId, CapabilityDecision> = {
    // MIT open-source capabilities: always allowed.
    editor_core: { allowed: true, tier: "open-source", reason: "open_source" },
    byok_models: { allowed: true, tier: "open-source", reason: "open_source" },
    local_models: { allowed: true, tier: "open-source", reason: "open_source" },
    browser_tests: { allowed: true, tier: "open-source", reason: "open_source" },
    ci_agent_check: { allowed: true, tier: "open-source", reason: "open_source" },
    background_job_single: { allowed: true, tier: "open-source", reason: "open_source" },
    project_export: { allowed: true, tier: "open-source", reason: "open_source" },
    basic_verification: { allowed: true, tier: "open-source", reason: "open_source" },

    // Commercial / metered capabilities: enforced server-side.
    hosted_turns: quotaDecision(
      plan.hostedTurns,
      nonNegativeInt(usage.hostedTurnsUsed),
      "month",
      "pro",
    ),
    hosted_tab: quotaDecision(plan.tabDaily, nonNegativeInt(usage.tabUsed), "day", "pro"),
    hosted_pr_checks: {
      allowed: false,
      tier: "commercial",
      reason: "plan_required",
      requiredPlan: "pro",
    },
    sandbox_runs: quotaDecision(0, nonNegativeInt(usage.sandboxUsed), "month", "pro"),
    concurrent_background_jobs: quotaDecision(
      plan.backgroundJobs,
      nonNegativeInt(usage.activeBackgroundJobs),
      "concurrent",
      "team",
    ),
    org_billing: {
      allowed: false,
      tier: "commercial",
      reason: "plan_required",
      requiredPlan: "team",
    },
  };

  return {
    plan: plan.id,
    deployment: input.deployment,
    isPaid,
    capabilities,
  };
}

export function checkCapability(
  snapshot: EntitlementSnapshot,
  capability: CapabilityId,
): CapabilityDecision {
  return snapshot.capabilities[capability];
}

export class EntitlementError extends Error {
  readonly capability: CapabilityId;
  readonly reason: EntitlementReason;
  readonly requiredPlan?: "pro" | "team";
  readonly status: number;

  constructor(capability: CapabilityId, decision: CapabilityDecision) {
    const detail =
      decision.reason === "quota_exceeded"
        ? `Quota exceeded for ${capability}.`
        : decision.requiredPlan
          ? `${capability} requires the ${decision.requiredPlan} plan.`
          : `${capability} is not available on this plan.`;
    super(detail);
    this.name = "EntitlementError";
    this.capability = capability;
    this.reason = decision.reason;
    this.requiredPlan = decision.requiredPlan;
    this.status = decision.reason === "quota_exceeded" ? 429 : 403;
  }
}

/**
 * Fail-closed server-side enforcement helper. Throws EntitlementError when
 * the requested capability is not permitted for the resolved snapshot.
 */
export function assertCapability(
  snapshot: EntitlementSnapshot,
  capability: CapabilityId,
): CapabilityDecision {
  const decision = checkCapability(snapshot, capability);
  if (!decision.allowed) {
    throw new EntitlementError(capability, decision);
  }
  return decision;
}
