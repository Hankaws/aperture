import assert from "node:assert/strict";
import { test } from "node:test";
import { PLANS, planLine, planById, paidPlansForSale } from "./plans.ts";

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
