import assert from "node:assert/strict";
import { test } from "node:test";
import { readPlanFirst } from "./plan-first.ts";

test("plan first is the default, and 0 means edit straight away", () => {
  assert.equal(readPlanFirst(() => null), true);
  assert.equal(readPlanFirst(() => "1"), true);
  assert.equal(readPlanFirst(() => "0"), false);
  assert.equal(
    readPlanFirst(() => {
      throw new Error("blocked");
    }),
    true,
  );
});
