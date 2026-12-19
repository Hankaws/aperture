import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { homepageBenchmarkCopy, unseenMisses } from "./hero-copy.ts";

test("the homepage benchmark copy matches results.json and names the listed set", () => {
  const { summary } = JSON.parse(readFileSync(new URL("./results.json", import.meta.url), "utf8"));
  assert.equal(summary.bad + summary.good, 48);
  assert.equal(summary.caughtCatchable, 27);
  assert.equal(summary.catchable, 27);
  assert.equal(unseenMisses(summary), 6);
  assert.equal(summary.falseAlarms, 1);
  assert.equal(summary.good, 15);
  assert.equal(
    homepageBenchmarkCopy(summary),
    "In a listed set of 48 staged edits, it stopped 27 of 27 mistakes a check can see. 6 changes no test covers got through, and 1 of 15 correct edits was flagged.",
  );
});

test("the landing hero uses the computed benchmark copy, not a hard-coded catch-rate line", () => {
  const src = readFileSync(
    new URL("../../components/site/landing/index.tsx", import.meta.url),
    "utf8",
  );
  assert.match(src, /homepageBenchmarkCopy/);
  assert.doesNotMatch(src, /Stopped \{stopped\} of \{visible\}/);
  assert.doesNotMatch(src, /that no check can see got through/);
});
