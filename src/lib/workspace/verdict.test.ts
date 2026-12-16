import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAnywayQuestion, applyBlockReason, applyLabel, checkVerdict } from "./verdict.ts";
import { canApply, checkStripState, type CheckStatus } from "./checks.ts";

const rows = (...statuses: CheckStatus[]) => statuses.map((status) => ({ status }));

test("all clear reads Safe to apply, counting the checks that passed out of those that ran", () => {
  const v = checkVerdict(rows("pass", "pass", "pass", "pass", "pass"));
  assert.equal(v.state, "safe");
  assert.equal(v.headline, "Safe to apply: all 5 checks passed");
  assert.equal(v.detail, "");
});

test("an already-failing check is not a pass and not a block, and the headline does not count it against the change", () => {
  const v = checkVerdict(rows("pass", "pass", "pass", "skip", "warn", "pass"));
  assert.equal(v.state, "safe");
  assert.equal(v.headline, "Safe to apply: nothing new fails (4 passed, 1 already failing)");
  assert.doesNotMatch(v.headline, /\d+ of \d+/);
  assert.equal(v.detail, "1 already failing before this change, not caused by it · 1 could not run");
});

test("a warning that is only worth a look is not called already failing", () => {
  const v = checkVerdict([
    { status: "pass" },
    { status: "pass" },
    { status: "warn", detail: "Already failing before this change: npm test failed on the base." },
    { status: "warn", detail: "Possible duplicate of #8." },
  ]);
  assert.equal(v.headline, "Safe to apply: nothing new fails (2 passed, 1 already failing, 1 worth a look)");
  assert.equal(v.alreadyFailing, 1);
  assert.equal(v.detail, "1 already failing before this change, not caused by it · 1 worth a look");
});

test("a warning that was already there is not called already failing", () => {
  const v = checkVerdict([
    { status: "pass" },
    { status: "warn", detail: "Already there before this change: src/cart.ts unused." },
    { status: "warn", detail: "Possible duplicate of #8." },
  ]);
  assert.equal(v.headline, "Safe to apply: nothing new fails (1 passed, 1 already there, 1 worth a look)");
  assert.equal(v.alreadyFailing, 0);
  assert.equal(
    v.detail,
    "1 already there before this change, not caused by it · 1 worth a look",
  );
});

test("a red check holds the change back and says how many failed", () => {
  const v = checkVerdict(rows("pass", "fail", "pass", "pass", "warn"));
  assert.equal(v.state, "held");
  assert.equal(v.headline, "Held back: this change fails 1 of 5 checks");
  assert.match(v.detail, /Apply is held/);
  assert.equal(checkVerdict(rows("fail", "fail", "pass")).headline, "Held back: this change fails 2 of 3 checks");
});

test("red wins over running for Apply, but the headline waits for the last check before counting", () => {
  const v = checkVerdict(rows("pass", "fail", "running", "warn", "pass", "skip"));
  assert.equal(v.state, "held");
  assert.equal(v.settled, false);
  assert.equal(v.headline, "Checking: 4 of 5 done, 1 failing so far");
  assert.doesNotMatch(v.headline, /Held back|fails \d+ of/);
  assert.match(v.detail, /Apply is held/);
  assert.match(v.detail, /1 still checking/);
  const done = checkVerdict(rows("pass", "fail", "fail", "warn", "pass", "skip"));
  assert.equal(done.settled, true);
  assert.equal(done.headline, "Held back: this change fails 2 of 5 checks");
  assert.doesNotMatch(done.detail, /still checking/);
});

test("while checks run it counts what is done, and Apply is not promised", () => {
  const v = checkVerdict(rows("pass", "running", "running", "pass"));
  assert.equal(v.state, "checking");
  assert.equal(v.headline, "Checking: 2 of 4 done");
  assert.match(v.detail, /unlocks/);
});

test("singular and empty cases read cleanly", () => {
  assert.equal(checkVerdict(rows("pass")).headline, "Safe to apply: the 1 check passed");
  assert.equal(checkVerdict(rows("fail")).headline, "Held back: this change fails 1 of 1 check");
  assert.equal(checkVerdict(rows("skip", "skip")).headline, "Nothing to check here");
  assert.equal(checkVerdict([]).headline, "Nothing to check here");
});

test("the verdict agrees with the strip state that gates Apply", () => {
  const cases: CheckStatus[][] = [
    ["pass", "pass"],
    ["pass", "warn", "skip"],
    ["fail", "pass"],
    ["running", "pass"],
    ["running", "fail"],
    ["skip"],
  ];
  const map = { safe: "clear", held: "failed", checking: "running" } as const;
  for (const statuses of cases) {
    assert.equal(map[checkVerdict(rows(...statuses)).state], checkStripState(rows(...statuses)), statuses.join(","));
  }
});

test("the Apply button names what it writes", () => {
  assert.equal(applyLabel(1, 1), "Apply 1 file");
  assert.equal(applyLabel(3, 1), "Apply 3 files");
  assert.equal(applyLabel(1, 2), "Keep this copy");
  assert.equal(applyLabel(4, 3), "Keep this copy");
});

test("the Apply button is blocked for the same reasons the store refuses", () => {
  const open = { agentRunning: false, checks: "clear" as const, notes: 0 };
  assert.equal(applyBlockReason(open), null);
  assert.equal(canApply("clear"), true);
  assert.equal(applyBlockReason({ ...open, agentRunning: true }), "Wait until this turn finishes");
  assert.equal(applyBlockReason({ ...open, checks: "running" }), "Waiting for the checks");
  assert.equal(applyBlockReason({ ...open, checks: null }), "Waiting for the checks");
  assert.equal(applyBlockReason({ ...open, checks: undefined }), "Waiting for the checks");
  assert.equal(applyBlockReason({ ...open, checks: "failed" }), "A check is red");
  assert.equal(applyBlockReason({ ...open, notes: 2 }), "Send or dismiss notes first");
  for (const checks of ["running", "failed", null, undefined] as const) {
    assert.equal(canApply(checks), applyBlockReason({ ...open, checks }) === null);
  }
});

test("Apply anyway asks once, naming how many checks fail", () => {
  assert.equal(applyAnywayQuestion(2), "Apply with 2 failing checks? The change goes into your files as it is.");
  assert.equal(applyAnywayQuestion(1), "Apply with 1 failing check? The change goes into your files as it is.");
  assert.match(applyAnywayQuestion(0), /1 failing check\?/);
});
