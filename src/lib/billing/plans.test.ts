import assert from "node:assert/strict";
import { test } from "node:test";
import { PLANS, planLine, planById, paidPlansForSale, PRICING_INTRO } from "./plans.ts";
import * as catalog from "./plans.ts";
import { showPricing } from "./pricing-visible.ts";

test("a plan in one line does not lead into a list", () => {
  for (const plan of PLANS) assert.doesNotMatch(planLine(plan), /:$/, plan.id);
  for (const id of ["pro", "team", "unknown"]) assert.equal(planById(id).id, "hobby");
});

test("Hobby, the plan anyone can choose, has Tab, five keys, a background job and external agents, but no server sandbox", () => {
  const hobby = planById("hobby");
  assert.equal(hobby.backgroundJobs, 1);
  assert.equal(hobby.acp, true);
  assert.equal(hobby.tab, true);
  assert.ok(hobby.byokSlots >= 5);
  // The sandbox is the one cost that is not the person's key: it stays on the paid plans.
  assert.equal(hobby.sandboxRuns, 0);
});

test("community builds have no checkout or prices", () => {
  assert.equal(paidPlansForSale, false);
  for (const plan of PLANS) assert.equal("monthly" in plan, false);
});

test("the community catalog contains precisely the free plan and all legacy IDs resolve to it", () => {
  assert.deepEqual(
    PLANS.map((entry) => entry.id),
    ["hobby"],
  );
  const hobby = PLANS[0];
  assert.ok(hobby);
  for (const id of ["hobby", "pro", "team", "", "unknown", "PRO"])
    assert.strictEqual(planById(id), hobby);
  assert.equal(hobby.name, "Hobby");
  assert.equal(hobby.sandboxRuns, 0);
  assert.equal(hobby.backgroundJobs, 1);
});

test("community pricing copy and navigation advertise free use, not buying a plan", () => {
  assert.equal(showPricing, false);
  assert.equal(paidPlansForSale, false);
  assert.match(PRICING_INTRO, /free and open source/i);
  assert.match(PRICING_INTRO, /own model key|local model/i);
  assert.match(PRICING_INTRO, /Agent Check in your own GitHub Actions/i);
  assert.doesNotMatch(PRICING_INTRO, /\$\s*\d|per seat|checkout|subscribe|Get Pro|Get Team/i);
  for (const plan of PLANS)
    for (const key of ["monthly", "foundingMonthly", "price", "alsoIncluded"])
      assert.equal(Object.hasOwn(plan, key), false);
});

test("the free catalogue API has no legacy commercial quote or plan-change functions", () => {
  for (const name of [
    "foundingPriceNote",
    "planAvailable",
    "planChangeRefusal",
    "planPriceUnit",
    "pricingIntro",
    "pricingVisible",
    "publicPlanCard",
    "sandboxAllowance",
  ]) {
    assert.equal(Object.hasOwn(catalog, name), false, name);
  }
});

test("the legacy-plan catalogue fallback exposes only the free replay and BYOK contract", () => {
  for (const id of ["hobby", "pro", "team"]) {
    const plan = planById(id);
    assert.deepEqual(plan, {
      id: "hobby",
      name: "Hobby",
      blurb: "You bring your own model key.",
      hostedTurns: 50,
      byokSlots: 5,
      tab: true,
      tabDaily: 0,
      backgroundJobs: 1,
      sandboxRuns: 0,
      acp: true,
    });
  }
});
