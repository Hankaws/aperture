import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EntitlementError,
  OPEN_SOURCE_CAPABILITIES,
  activeBillingProvider,
  assertCapability,
  checkCapability,
  commercialSalesEnabled,
  deploymentMode,
  resolveEntitlements,
} from "./entitlements.ts";
import { paidPlansForSale } from "./plans.ts";
import { effectivePlan } from "./subscription.ts";

const VALID_POLAR_SECRET =
  "whsec_" + Buffer.from("0123456789abcdef0123456789abcdef").toString("base64");

function polarEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    APERTURE_DEPLOYMENT_MODE: "hosted",
    APERTURE_BILLING_PROVIDER: "polar",
    APERTURE_BILLING_ENABLED: "1",
    POLAR_ENVIRONMENT: "sandbox",
    POLAR_ACCESS_TOKEN: "polar_oat_test",
    POLAR_WEBHOOK_SECRET: VALID_POLAR_SECRET,
    POLAR_PRODUCT_PRO: "prod_pro_1",
    POLAR_PRODUCT_TEAM: "prod_team_1",
    ...extra,
  };
}

describe("deployment boundary and billing provider selection", () => {
  it("defaults to self-hosted mode and disables commercial sales", () => {
    assert.equal(deploymentMode({}), "self-hosted");
    assert.equal(deploymentMode({ APERTURE_DEPLOYMENT_MODE: "other" }), "self-hosted");
    assert.equal(deploymentMode({ APERTURE_DEPLOYMENT_MODE: "hosted" }), "hosted");
    assert.equal(activeBillingProvider({}), "none");
    assert.equal(commercialSalesEnabled({}), false);
  });

  it("never activates legacy Paddle even when Paddle env vars exist", () => {
    const env = {
      APERTURE_DEPLOYMENT_MODE: "hosted",
      APERTURE_BILLING_PROVIDER: "paddle",
      APERTURE_BILLING_ENABLED: "1",
      PADDLE_ENVIRONMENT: "sandbox",
      PADDLE_API_KEY: "pdl_key",
    };
    assert.equal(activeBillingProvider(env), "none");
    assert.equal(commercialSalesEnabled(env), false);
  });

  it("enables Polar sandbox sales only when hosted + Polar config + billing enabled are all set", () => {
    assert.equal(activeBillingProvider(polarEnv()), "polar");
    assert.equal(commercialSalesEnabled(polarEnv()), true);
    assert.equal(
      commercialSalesEnabled(polarEnv({ APERTURE_DEPLOYMENT_MODE: "self-hosted" })),
      false,
    );
    assert.equal(commercialSalesEnabled(polarEnv({ APERTURE_BILLING_ENABLED: "0" })), false);
    assert.equal(commercialSalesEnabled(polarEnv({ POLAR_WEBHOOK_SECRET: "" })), false);
  });

  it("never describes checkout as open when sign-in is disabled", () => {
    for (const environment of ["sandbox", "production"]) {
      assert.equal(
        commercialSalesEnabled(
          polarEnv({
            POLAR_ENVIRONMENT: environment,
            APERTURE_POLAR_LIVE_APPROVED: "1",
            VITE_AUTH_ENABLED: "false",
          }),
        ),
        false,
      );
    }
  });

  it("blocks Polar production sales unless APERTURE_POLAR_LIVE_APPROVED=1 is explicitly set", () => {
    assert.equal(commercialSalesEnabled(polarEnv({ POLAR_ENVIRONMENT: "production" })), false);
    const approved = polarEnv({
      POLAR_ENVIRONMENT: "production",
      APERTURE_POLAR_LIVE_APPROVED: "1",
    });
    assert.equal(commercialSalesEnabled(approved, true), true);
  });

  it("opens no checkout for money while the plans are not for sale, whatever the host's settings say", () => {
    const approved = polarEnv({
      POLAR_ENVIRONMENT: "production",
      APERTURE_POLAR_LIVE_APPROVED: "1",
    });
    assert.equal(commercialSalesEnabled(approved, false), false);
    assert.equal(commercialSalesEnabled(approved), paidPlansForSale);
    // The sandbox takes none, so it can be tried at any time.
    assert.equal(commercialSalesEnabled(polarEnv(), false), true);
  });
});

describe("open-source vs commercial entitlements", () => {
  it("always allows every MIT open-source capability on Hobby and self-hosted deployments", () => {
    for (const mode of ["self-hosted", "hosted"] as const) {
      const snap = resolveEntitlements({ plan: "hobby", deployment: mode });
      assert.equal(snap.isPaid, false);
      for (const cap of OPEN_SOURCE_CAPABILITIES) {
        const decision = checkCapability(snap, cap);
        assert.equal(decision.allowed, true, `${cap} must stay allowed on ${mode}`);
        assert.equal(decision.tier, "open-source");
        assert.equal(decision.reason, "open_source");
      }
    }
  });

  it("keeps open-source capabilities allowed even after a paid subscription lapses", () => {
    const lapsedPlan = effectivePlan(
      {
        plan: "pro",
        billing_subscription_id: "sub_1",
        billing_status: "canceled",
      },
      Date.now(),
    );
    assert.equal(lapsedPlan, "hobby");
    const snap = resolveEntitlements({ plan: lapsedPlan, deployment: "hosted" });
    for (const cap of OPEN_SOURCE_CAPABILITIES) {
      assert.equal(checkCapability(snap, cap).allowed, true);
    }
    assert.equal(checkCapability(snap, "hosted_pr_checks").allowed, false);
    assert.equal(checkCapability(snap, "sandbox_runs").allowed, false);
  });

  it("fails closed on commercial capabilities for Hobby", () => {
    const snap = resolveEntitlements({ plan: "hobby", deployment: "hosted" });
    assert.equal(checkCapability(snap, "hosted_pr_checks").allowed, false);
    assert.equal(checkCapability(snap, "hosted_pr_checks").reason, "plan_required");
    assert.equal(checkCapability(snap, "sandbox_runs").allowed, false);
    assert.equal(checkCapability(snap, "sandbox_runs").reason, "plan_required");
    assert.equal(checkCapability(snap, "hosted_tab").allowed, false);
    assert.equal(checkCapability(snap, "org_billing").allowed, false);
    assert.equal(checkCapability(snap, "org_billing").requiredPlan, "team");

    assert.throws(
      () => assertCapability(snap, "sandbox_runs"),
      (err: unknown) =>
        err instanceof EntitlementError &&
        err.capability === "sandbox_runs" &&
        err.reason === "plan_required" &&
        err.status === 403,
    );
  });

  it("enforces quotas server-side for Pro and Team", () => {
    const proAtLimit = resolveEntitlements({
      plan: "pro",
      deployment: "hosted",
      usage: {
        hostedTurnsUsed: 500,
        tabUsed: 100,
        sandboxUsed: 70,
        activeBackgroundJobs: 1,
      },
    });
    assert.equal(checkCapability(proAtLimit, "hosted_pr_checks").allowed, true);
    assert.equal(checkCapability(proAtLimit, "hosted_tab").allowed, true);
    assert.equal(checkCapability(proAtLimit, "hosted_tab").quota?.remaining, 150);
    assert.equal(checkCapability(proAtLimit, "hosted_turns").allowed, false);
    assert.equal(checkCapability(proAtLimit, "hosted_turns").reason, "quota_exceeded");
    assert.equal(checkCapability(proAtLimit, "sandbox_runs").allowed, false);
    assert.equal(checkCapability(proAtLimit, "sandbox_runs").reason, "quota_exceeded");
    assert.equal(checkCapability(proAtLimit, "concurrent_background_jobs").allowed, false);
    assert.equal(checkCapability(proAtLimit, "org_billing").allowed, false);

    assert.throws(
      () => assertCapability(proAtLimit, "sandbox_runs"),
      (err: unknown) =>
        err instanceof EntitlementError && err.reason === "quota_exceeded" && err.status === 429,
    );

    const team = resolveEntitlements({
      plan: "team",
      deployment: "hosted",
      usage: {
        sandboxUsed: 250,
        sandboxCap: 600,
        activeBackgroundJobs: 2,
      },
    });
    assert.equal(checkCapability(team, "org_billing").allowed, true);
    assert.equal(checkCapability(team, "sandbox_runs").allowed, true);
    assert.equal(checkCapability(team, "sandbox_runs").quota?.remaining, 350);
    assert.equal(checkCapability(team, "concurrent_background_jobs").allowed, true);
    assert.equal(checkCapability(team, "concurrent_background_jobs").quota?.remaining, 1);
  });
});
