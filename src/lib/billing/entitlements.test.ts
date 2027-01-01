import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  EntitlementError,
  OPEN_SOURCE_CAPABILITIES,
  assertCapability,
  checkCapability,
  deploymentMode,
  resolveEntitlements,
} from "./entitlements.ts";
import { paidPlansForSale } from "./plans.ts";

describe("community deployment", () => {
  it("keeps enforcement enabled on hosted deployments without enabling sales", () => {
    assert.equal(deploymentMode({}), "self-hosted");
    assert.equal(deploymentMode({ APERTURE_DEPLOYMENT_MODE: "hosted" }), "hosted");
    assert.equal(paidPlansForSale, false);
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

  it("never restores a paid plan, seat or external sandbox allowance", () => {
    for (const plan of ["pro", "team"] as const) {
      const snap = resolveEntitlements({
        plan,
        deployment: "hosted",
        usage: { sandboxCap: 600, activeBackgroundJobs: 1 },
      });
      assert.equal(snap.plan, "hobby");
      assert.equal(snap.isPaid, false);
      for (const cap of [
        "hosted_pr_checks",
        "sandbox_runs",
        "org_billing",
        "concurrent_background_jobs",
      ] as const)
        assert.equal(checkCapability(snap, cap).allowed, false);
    }
  });
});
