import assert from "node:assert/strict";
import { test } from "node:test";
import { ApplyOverride } from "./apply-override.ts";
import { nextAction } from "./next-action.ts";

const red = () =>
  nextAction({
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 2,
    checks: "failed",
  });

test("signed out, the demo offers no Apply anyway on a red check: Send back is the only way on", () => {
  assert.equal(ApplyOverride.offered(null), false);
  assert.equal(ApplyOverride.offered(undefined), false);
  const next = ApplyOverride.gate(red(), ApplyOverride.offered(null));
  assert.equal(next.kind, "fix");
  assert.equal(next.cta, "Send back");
  assert.equal(next.altCta, undefined);
  assert.equal(next.altKind, undefined);
  assert.doesNotMatch(next.detail, /apply/i);
  assert.doesNotMatch(ApplyOverride.heldMessage(false), /Apply anyway/);
});

test("signed in, the editor keeps Apply anyway on a red check", () => {
  assert.equal(ApplyOverride.offered({ id: "u1" }), true);
  const next = ApplyOverride.gate(red(), ApplyOverride.offered({ id: "u1" }));
  assert.equal(next.cta, "Send back");
  assert.equal(next.altCta, "Apply anyway");
  assert.equal(next.altKind, "apply");
  assert.match(ApplyOverride.heldMessage(true), /Apply anyway/);
});

test("signed out, a green change keeps its own Apply now: only the red-check override is taken away", () => {
  const green = nextAction({
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 2,
    checks: "clear",
  });
  assert.deepEqual(ApplyOverride.gate(green, false), green);
});
