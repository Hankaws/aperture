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
import { paidPlansForSale, planById } from "./plans.ts";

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

  it("retains all MIT capabilities while ignoring legacy plan IDs and plan objects", () => {
    for (const deployment of ["self-hosted", "hosted"] as const) {
      const usage = {
        hostedTurnsUsed: 50,
        tabUsed: 99,
        sandboxUsed: 9,
        sandboxCap: 9999,
        activeBackgroundJobs: 1,
      };
      const expected = resolveEntitlements({ plan: "hobby", deployment, usage });
      for (const id of ["pro", "team"] as const) {
        const forged = {
          ...planById("hobby"),
          id,
          hostedTurns: 9999,
          tabDaily: 9999,
          sandboxRuns: 9999,
          backgroundJobs: 9999,
        };
        for (const plan of [id, forged]) {
          const snap = resolveEntitlements({ plan, deployment, usage });
          assert.deepEqual(snap, expected);
          for (const cap of OPEN_SOURCE_CAPABILITIES)
            assert.deepEqual(checkCapability(snap, cap), {
              allowed: true,
              tier: "open-source",
              reason: "open_source",
            });
        }
      }
    }
  });

  it("applies the single-job quota and rejects fabricated sandbox allowances", () => {
    for (const deployment of ["self-hosted", "hosted"] as const) {
      for (const plan of ["hobby", "pro", "team"] as const) {
        const free = resolveEntitlements({
          plan,
          deployment,
          usage: { activeBackgroundJobs: 0, sandboxCap: 9999 },
        });
        assert.deepEqual(assertCapability(free, "concurrent_background_jobs").quota, {
          cap: 1,
          used: 0,
          remaining: 1,
          period: "concurrent",
        });
        assert.deepEqual(checkCapability(free, "sandbox_runs").quota, {
          cap: 0,
          used: 0,
          remaining: 0,
          period: "month",
        });
        assert.throws(
          () => assertCapability(free, "sandbox_runs"),
          (err: unknown) =>
            err instanceof EntitlementError && err.status === 403 && err.reason === "plan_required",
        );
        const occupied = resolveEntitlements({
          plan,
          deployment,
          usage: { activeBackgroundJobs: 1 },
        });
        assert.deepEqual(checkCapability(occupied, "concurrent_background_jobs").quota, {
          cap: 1,
          used: 1,
          remaining: 0,
          period: "concurrent",
        });
        assert.throws(
          () => assertCapability(occupied, "concurrent_background_jobs"),
          (err: unknown) =>
            err instanceof EntitlementError &&
            err.status === 429 &&
            err.reason === "quota_exceeded",
        );
      }
    }
  });

  it("retains the free replay allowance without blocking personally supplied model keys", () => {
    for (const deployment of ["self-hosted", "hosted"] as const) {
      for (const plan of ["hobby", "pro", "team"] as const) {
        const almost = resolveEntitlements({ plan, deployment, usage: { hostedTurnsUsed: 49 } });
        assert.deepEqual(assertCapability(almost, "hosted_turns").quota, {
          cap: 50,
          used: 49,
          remaining: 1,
          period: "month",
        });
        const exhausted = resolveEntitlements({ plan, deployment, usage: { hostedTurnsUsed: 50 } });
        assert.throws(
          () => assertCapability(exhausted, "hosted_turns"),
          (err: unknown) =>
            err instanceof EntitlementError &&
            err.status === 429 &&
            err.reason === "quota_exceeded",
        );
        assert.equal(checkCapability(exhausted, "byok_models").allowed, true);
        assert.equal(checkCapability(exhausted, "local_models").allowed, true);
      }
    }
  });
});
