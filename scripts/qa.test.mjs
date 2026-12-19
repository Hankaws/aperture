import assert from "node:assert/strict";
import { test } from "node:test";
import { chooseSteps } from "./qa.mjs";

test("npm run qa runs every CI step by default, in CI's order", () => {
  assert.deepEqual(chooseSteps([]).steps, [
    "typecheck",
    "lint",
    "unit",
    "bundles",
    "e2e",
    "smoke",
    "a11y",
  ]);
});

test("--fast, --only and --skip pick the steps; an unknown one is refused", () => {
  assert.deepEqual(chooseSteps(["--fast"]).steps, ["typecheck", "lint", "unit"]);
  assert.deepEqual(chooseSteps(["--only", "smoke,e2e"]).steps, ["e2e", "smoke"]);
  assert.deepEqual(chooseSteps(["--skip", "a11y,bundles"]).steps, [
    "typecheck",
    "lint",
    "unit",
    "e2e",
    "smoke",
  ]);
  assert.match(chooseSteps(["--only", "deploy"]).error, /Unknown step: deploy/);
});
