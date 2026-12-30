import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PLANS,
  foundingPriceNote,
  paidPlansForSale,
  planAvailable,
  planById,
  planChangeRefusal,
  planLine,
  planPriceUnit,
  PRICING_INTRO,
  pricingIntro,
  pricingVisible,
  publicPlanCard,
  sandboxAllowance,
} from "./plans.ts";

test("only the free plan can be had while checkout is closed; every plan once it opens", () => {
  assert.deepEqual(
    PLANS.filter((p) => planAvailable(p)).map((p) => p.id),
    ["hobby"],
  );
  assert.deepEqual(
    PLANS.filter((p) => planAvailable(p, true)).map((p) => p.id),
    ["hobby", "pro", "team"],
  );
});

test("a plan in one line does not lead into a list", () => {
  for (const plan of PLANS) assert.doesNotMatch(planLine(plan), /:$/, plan.id);
  assert.equal(planLine(planById("team")), "Everything in Pro, and more.");
});

test("what a card says is included from another plan is in that plan's own list", () => {
  for (const plan of PLANS) {
    if (!plan.alsoIncluded) continue;
    const { from, features } = plan.alsoIncluded;
    const source = PLANS.find((p) => p.name === from);
    assert.ok(source, from);
    assert.ok(plan.blurb.startsWith(`Everything in ${from},`), plan.id);
    const held = [...source.features, ...(source.alsoIncluded?.features ?? [])];
    for (const feature of features) assert.ok(held.includes(feature), feature);
  }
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

/** 6 minutes on 2 vCPUs and 4 GB at Vercel iad1 rates: about 3.4 cents. */
const worstRunUsd = 2 * 0.1 * 0.128 + 4 * 0.1 * 0.0212;
const polarStarterFee = (price: number) => price * 0.05 + 0.5;
const worstCaseMargin = (price: number, runs: number) =>
  (price - polarStarterFee(price) - runs * worstRunUsd) / price;

test("Team's sandbox cap is 200 per seat and pools across the org", () => {
  const team = planById("team");
  assert.equal(team.sandboxRuns, 200);
  assert.equal(sandboxAllowance(team, 1), 200);
  assert.equal(sandboxAllowance(team, 3), 600);
  assert.equal(sandboxAllowance(planById("pro"), 3), 70, "Pro is not multiplied by seats");
  assert.equal(sandboxAllowance(planById("hobby"), 5), 0);
});

test("worst-case sandbox cost at the published caps keeps about 70% of list price after Polar's Starter fee", () => {
  // Target is ~70%. Team at 200 is 69.8% because 200 is a round number.
  const pro = planById("pro");
  const team = planById("team");
  assert.equal(pro.sandboxRuns, 70);
  assert.equal(team.sandboxRuns, 200);
  assert.ok(
    worstCaseMargin(pro.monthly, 70) >= 0.69,
    `pro list ${worstCaseMargin(pro.monthly, 70)}`,
  );
  assert.ok(
    worstCaseMargin(team.monthly, 200) >= 0.69,
    `team list ${worstCaseMargin(team.monthly, 200)}`,
  );
  // Founding prices keep the same caps, so the worst-case margin is lower.
  assert.equal(pro.foundingMonthly, 9);
  assert.equal(team.foundingMonthly, 19);
  assert.ok(worstCaseMargin(9, 70) < 0.7);
  assert.ok(worstCaseMargin(19, 200) < 0.7);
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
  assert.equal(
    foundingPriceNote(pro),
    "Founding price $9 / mo for the first 50 customers, locked for 12 months.",
  );
  assert.deepEqual(pro.features, [
    "Hosted Agent Check / Aperture Bot on your pull requests",
    "A red check blocks the merge; a skipped check never shows as a pass",
    "Tests that need real Node run in a sandbox (70 a month)",
  ]);
  assert.equal(team.monthly, 29);
  assert.equal(planPriceUnit(team), " / seat / mo");
  assert.equal(
    foundingPriceNote(team),
    "Founding price $19 / seat / mo for the first 50 customers, locked for 12 months.",
  );
  assert.deepEqual(team.features, [
    "Sandbox tests (200 per seat a month, shared across your team)",
    "Three concurrent background jobs",
    "Starts at 2 seats, one bill for the org",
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

test("Hobby can be had whether or not the paid plans are for sale", () => {
  for (const forSale of [true, false]) {
    const hobby = publicPlanCard(planById("hobby"), forSale);
    assert.equal(hobby.comingSoon, false);
    assert.equal(hobby.showPrice, true);
    assert.ok(hobby.features.length > 0);
    assert.equal(hobby.cta, "Start free");
  }
});

test("paid plans are not for sale now: no page names a price or offers a list to join", () => {
  assert.equal(paidPlansForSale, false);
  assert.equal(PRICING_INTRO, pricingIntro(false));
  assert.match(PRICING_INTRO, /Pro and Team are coming soon/);
  assert.doesNotMatch(PRICING_INTRO, /\$\d|hosted Agent Check|sandbox/);
  for (const id of ["pro", "team"] as const) {
    const card = publicPlanCard(planById(id));
    assert.equal(card.comingSoon, true, id);
    assert.equal(card.showPrice, false, id);
    // Nothing keeps a list of who asked, so nothing says there is one.
    assert.equal(card.cta, "Coming soon", id);
    assert.ok(card.features.length > 0, id);
    assert.doesNotMatch(card.blurb, /\$\d/);
  }
});

test("on sale, public cards show the list price and the way to buy", () => {
  assert.match(pricingIntro(true), /Pro is \$12 a month/);
  assert.match(pricingIntro(true), /Team is \$29 per seat a month/);
  assert.doesNotMatch(pricingIntro(true), /coming soon|Founding price/);
  for (const id of ["pro", "team"] as const) {
    const card = publicPlanCard(planById(id), true);
    assert.equal(card.comingSoon, false, id);
    assert.equal(card.showPrice, true, id);
    assert.equal(card.cta, id === "pro" ? "Get Pro" : "Get Team", id);
    assert.ok(card.features.length > 0, id);
  }
});
