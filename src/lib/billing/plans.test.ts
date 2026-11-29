import assert from "node:assert/strict";
import { test } from "node:test";
import { PLANS, foundingPriceNote, planAvailable, planById, planChangeRefusal, planPriceUnit, pricingVisible } from "./plans.ts";

test("only the free plan can be had while checkout is closed; every plan once it opens", () => {
  assert.deepEqual(PLANS.filter((p) => planAvailable(p)).map((p) => p.id), ["hobby"]);
  assert.deepEqual(PLANS.filter((p) => planAvailable(p, true)).map((p) => p.id), ["hobby", "pro", "team"]);
});

test("pricing is hidden when sign-in is off", () => {
  assert.equal(pricingVisible(false), false);
  assert.equal(pricingVisible(true), true);
});

test("the server refuses paid plans with sign-in off", () => {
  for (const id of ["pro", "team"]) {
    const refusal = planChangeRefusal(planById(id), true);
    assert.match(refusal ?? "", /sign-in is off/, id);
  }
});

test("the server never switches to a paid plan without a payment", () => {
  for (const id of ["pro", "team"]) {
    const refusal = planChangeRefusal(planById(id), false);
    assert.match(refusal ?? "", /bought through checkout/, id);
  }
});

test("Pro's sandbox allowance still costs less than a month of Pro at list price", () => {
  // 6 minutes on 2 vCPUs and 4 GB at Vercel's iad1 rates (plans/020): about 3.4 cents.
  const worstRunUsd = 2 * 0.1 * 0.128 + 4 * 0.1 * 0.0212;
  const plan = planById("pro");
  const earned = plan.monthly - (plan.monthly * 0.05 + 0.5);
  assert.ok(plan.sandboxRuns * worstRunUsd < earned, `pro: ${plan.sandboxRuns} runs vs $${earned}`);
});

test("Team publishes $29/seat and 1,000 sandbox runs, which can exceed worst-case run cost", () => {
  const team = planById("team");
  assert.equal(team.monthly, 29);
  assert.equal(team.sandboxRuns, 1000);
  // At the same iad1 rates, 1,000 worst-case runs can cost more than $29/seat
  // earns after fees. The published allowance stays 1,000; this records that
  // and does not quietly shrink it.
  const worstRunUsd = 2 * 0.1 * 0.128 + 4 * 0.1 * 0.0212;
  const earned = team.monthly - (team.monthly * 0.05 + 0.5);
  assert.ok(team.sandboxRuns * worstRunUsd > earned, `team: ${team.sandboxRuns} runs vs $${earned}`);
});

test("the published list prices, founding offers and feature lists match the pricing copy", () => {
  const hobby = planById("hobby");
  const pro = planById("pro");
  const team = planById("team");
  assert.equal(hobby.monthly, 0);
  assert.equal(planPriceUnit(hobby), " / mo");
  assert.deepEqual(hobby.features, [
    "Composer, Chat, and Inline, not gated",
    "Plan before the first diff",
    "One send = one call on your key",
    "Up to five bring-your-own keys",
    "Tests run free in your browser",
    "Agent Check in your own GitHub Actions",
    "MCP check_change for your own agent",
    "One background job",
    "Download a zip of the project",
  ]);
  assert.equal(pro.monthly, 12);
  assert.equal(foundingPriceNote(pro), "Founding price $9 / mo for the first 50 customers, locked for 12 months.");
  assert.deepEqual(pro.features, [
    "Hosted Agent Check / Aperture Bot on your pull requests",
    "A red check blocks the merge; a skipped check never shows as a pass",
    "Tests that need real Node run in a sandbox (300 a month)",
  ]);
  assert.equal(team.monthly, 29);
  assert.equal(planPriceUnit(team), " / seat / mo");
  assert.equal(foundingPriceNote(team), "Founding price $19 / seat / mo for the first 50 customers, locked for 12 months.");
  assert.deepEqual(team.features, [
    "Sandbox tests (1,000 a month)",
    "Three concurrent background jobs",
    "Org billing for your team",
  ]);
});

test("the free plan can always be chosen", () => {
  assert.equal(planChangeRefusal(planById("hobby"), true), null);
  assert.equal(planChangeRefusal(planById("hobby"), false), null);
});

test("Hobby, the plan anyone can choose, has Tab, five keys, a background job and external agents, but no server sandbox", () => {
  const hobby = planById("hobby");
  assert.equal(planAvailable(hobby), true);
  assert.equal(hobby.backgroundJobs, 1);
  assert.equal(hobby.acp, true);
  assert.equal(hobby.tab, true);
  assert.ok(hobby.byokSlots >= 5);
  // The sandbox is the one cost that is not the person's key: it stays on the paid plans.
  assert.equal(hobby.sandboxRuns, 0);
});
