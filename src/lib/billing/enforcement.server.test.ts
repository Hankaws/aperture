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

  it("allows Pro hosted PR checks and sandbox runs until the monthly quota is spent", async () => {
    assert.deepEqual(await authorizeHostedPrCheck("user_1", deps(HOSTED, pro())), {
      ok: true,
      enforced: true,
    });
    assert.deepEqual(await authorizeSandboxRun("user_1", deps(HOSTED, pro({ sandboxUsed: 69 }))), {
      ok: true,
      enforced: true,
    });
    const spent = await authorizeSandboxRun("user_1", deps(HOSTED, pro({ sandboxUsed: 70 })));
    assert.equal(spent.ok, false);
    if (!spent.ok) {
      assert.equal(spent.code, "quota_exceeded");
      assert.equal(spent.status, 429);
    }
  });

  it("caps Pro at one concurrent job and Team at three", async () => {
    const proFull = await authorizeBackgroundJobStart(
      "user_1",
      deps(HOSTED, pro({ activeBackgroundJobs: 1 })),
    );
    assert.equal(proFull.ok, false);
    if (!proFull.ok) assert.equal(proFull.code, "concurrency_limit_reached");

    assert.deepEqual(
      await authorizeBackgroundJobStart("user_1", deps(HOSTED, team({ activeBackgroundJobs: 2 }))),
      { ok: true, enforced: true },
    );
    const teamFull = await authorizeBackgroundJobStart(
      "user_1",
      deps(HOSTED, team({ activeBackgroundJobs: 3 })),
    );
    assert.equal(teamFull.ok, false);
    if (!teamFull.ok) {
      assert.equal(teamFull.code, "concurrency_limit_reached");
      assert.equal(teamFull.status, 429);
      assert.match(teamFull.error, /3 of 3/);
    }
    assert.deepEqual(await authorizeHostedPrCheck("user_1", deps(HOSTED, team())), {
      ok: true,
      enforced: true,
    });
  });

  it("uses the org-pooled sandbox cap for Team", async () => {
    assert.deepEqual(
      await authorizeSandboxRun(
        "user_1",
        deps(HOSTED, team({ sandboxUsed: 250, sandboxCap: 600 })),
      ),
      { ok: true, enforced: true },
    );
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
