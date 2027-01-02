import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { resolveEntitlements, type EntitlementSnapshot } from "./entitlements.ts";
import {
  authorizeBackgroundJobStart,
  authorizeHostedPrCheck,
  authorizeSandboxRun,
  checkHostedEntitlement,
  type HostedEnforcementDeps,
} from "./enforcement.server.ts";

const SELF_HOSTED = {};
const HOSTED = { APERTURE_DEPLOYMENT_MODE: "hosted" };

function snapshotLoader(snapshot: EntitlementSnapshot, calls = { count: 0 }) {
  return async () => {
    calls.count += 1;
    return snapshot;
  };
}

function deps(
  env: Record<string, string | undefined>,
  snapshot: EntitlementSnapshot,
  extra: Partial<HostedEnforcementDeps> = {},
): HostedEnforcementDeps {
  return {
    env,
    loadSnapshot: snapshotLoader(snapshot),
    accountBlocked: async () => false,
    ...extra,
  };
}

const hobby = (usage = {}) => resolveEntitlements({ plan: "hobby", deployment: "hosted", usage });
const pro = (usage = {}) => resolveEntitlements({ plan: "pro", deployment: "hosted", usage });
const team = (usage = {}) => resolveEntitlements({ plan: "team", deployment: "hosted", usage });

describe("hosted entitlement enforcement: self-hosted mode stays ungated", () => {
  it("allows every gated capability without loading entitlements", async () => {
    for (const env of [SELF_HOSTED, { APERTURE_DEPLOYMENT_MODE: "self-hosted" }]) {
      const calls = { count: 0 };
      let blockedCalls = 0;
      const d: HostedEnforcementDeps = {
        env,
        loadSnapshot: async () => {
          calls.count += 1;
          throw new Error("must not load");
        },
        accountBlocked: async () => {
          blockedCalls += 1;
          return true;
        },
      };
      for (const result of [
        await authorizeHostedPrCheck("user_1", d),
        await authorizeSandboxRun("user_1", d),
        await authorizeBackgroundJobStart("user_1", d),
      ]) {
        assert.deepEqual(result, { ok: true, enforced: false });
      }
      assert.equal(calls.count, 0);
      assert.equal(blockedCalls, 0);
    }
  });
});

describe("hosted entitlement enforcement: hosted mode", () => {
  it("refuses hosted PR checks and server sandbox runs on Hobby", async () => {
    const pr = await authorizeHostedPrCheck("user_1", deps(HOSTED, hobby()));
    assert.equal(pr.ok, false);
    if (!pr.ok) {
      assert.equal(pr.code, "entitlement_required");
      assert.equal(pr.status, 403);
      assert.equal(pr.requiredPlan, "pro");
      assert.match(pr.error, /Agent Check in your own GitHub Actions stays free/);
    }
    const run = await authorizeSandboxRun("user_1", deps(HOSTED, hobby()));
    assert.equal(run.ok, false);
    if (!run.ok) {
      assert.equal(run.code, "entitlement_required");
      assert.equal(run.status, 403);
      assert.match(run.error, /browser/);
    }
  });

  it("keeps the one free background job on Hobby and refuses a second", async () => {
    const first = await authorizeBackgroundJobStart(
      "user_1",
      deps(HOSTED, hobby({ activeBackgroundJobs: 0 })),
    );
    assert.deepEqual(first, { ok: true, enforced: true });
    const second = await authorizeBackgroundJobStart(
      "user_1",
      deps(HOSTED, hobby({ activeBackgroundJobs: 1 })),
    );
    assert.equal(second.ok, false);
    if (!second.ok) {
      assert.equal(second.code, "concurrency_limit_reached");
      assert.equal(second.status, 429);
    }
  });

  it("cannot activate paid services from old Pro or Team settings", async () => {
    for (const snapshot of [pro(), team({ sandboxCap: 600 })]) {
      assert.equal((await authorizeHostedPrCheck("user_1", deps(HOSTED, snapshot))).ok, false);
      assert.equal((await authorizeSandboxRun("user_1", deps(HOSTED, snapshot))).ok, false);
    }
  });

  it("keeps exactly one background job for imported Pro and Team plan IDs", async () => {
    for (const load of [pro, team]) {
      assert.deepEqual(
        await authorizeBackgroundJobStart(
          "user_1",
          deps(HOSTED, load({ activeBackgroundJobs: 0 })),
        ),
        { ok: true, enforced: true },
      );
      const second = await authorizeBackgroundJobStart(
        "user_1",
        deps(HOSTED, load({ activeBackgroundJobs: 1 })),
      );
      assert.equal(second.ok, false);
      if (!second.ok) {
        assert.equal(second.status, 429);
        assert.equal(second.code, "concurrency_limit_reached");
        assert.equal(second.capability, "concurrent_background_jobs");
        assert.match(second.error, /1 of 1/);
      }
    }
  });

  it("refuses the server sandbox even with unused imported pooled allowance", async () => {
    let calls = 0;
    for (const sandboxUsed of [0, 250, 600]) {
      const result = await authorizeSandboxRun(
        "user_1",
        deps(HOSTED, team({ sandboxUsed, sandboxCap: 600 }), {
          accountBlocked: async () => {
            calls += 1;
            return false;
          },
        }),
      );
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(result.status, 403);
        assert.equal(result.code, "entitlement_required");
        assert.equal(result.capability, "sandbox_runs");
        assert.match(result.error, /browser/);
      }
    }
    assert.equal(calls, 3);
  });

  it("fails closed when the entitlement lookup fails, without leaking the error", async () => {
    const result = await checkHostedEntitlement("user_1", "sandbox_runs", {
      env: HOSTED,
      accountBlocked: async () => false,
      loadSnapshot: async () => {
        throw new Error("connect ECONNREFUSED db.internal:5432 password=hunter2 polar_oat_secret");
      },
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "entitlement_unavailable");
      assert.equal(result.status, 503);
    }
    const text = JSON.stringify(result);
    assert.doesNotMatch(text, /hunter2|polar_oat|ECONNREFUSED|db\.internal/);
  });

  it("fails closed when the deletion check fails", async () => {
    const result = await authorizeHostedPrCheck("user_1", {
      env: HOSTED,
      accountBlocked: async () => {
        throw new Error("relation does not exist");
      },
      loadSnapshot: snapshotLoader(team()),
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "entitlement_unavailable");
  });

  it("refuses deleted or deleting accounts even on a paid plan", async () => {
    const calls = { count: 0 };
    const result = await authorizeSandboxRun("user_1", {
      env: HOSTED,
      accountBlocked: async () => true,
      loadSnapshot: snapshotLoader(team(), calls),
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.code, "account_unavailable");
      assert.equal(result.status, 403);
    }
    assert.equal(calls.count, 0);
  });

  it("refuses an empty user id", async () => {
    const result = await authorizeBackgroundJobStart("", deps(HOSTED, team()));
    assert.equal(result.ok, false);
  });

  it("never includes provider or billing internals in refusals", async () => {
    const refusals = await Promise.all([
      authorizeHostedPrCheck("user_1", deps(HOSTED, hobby())),
      authorizeSandboxRun("user_1", deps(HOSTED, pro({ sandboxUsed: 70 }))),
      authorizeBackgroundJobStart("user_1", deps(HOSTED, team({ activeBackgroundJobs: 3 }))),
    ]);
    for (const refusal of refusals) {
      assert.equal(refusal.ok, false);
      assert.doesNotMatch(JSON.stringify(refusal), /polar|paddle|token|secret|subscription|sql/i);
    }
  });
});
