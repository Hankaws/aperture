import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyAnywayQuestion,
  applyBlockReason,
  applyLabel,
  appliedLine,
  checkVerdict,
  pictureOf,
  pictureTiles,
  type CheckPicture,
} from "./verdict.ts";
import { canApply, checkStripState, type CheckStatus } from "./checks.ts";

const rows = (...statuses: CheckStatus[]) => statuses.map((status) => ({ status }));

test("all clear reads Safe to apply, counting the checks that passed out of those that ran", () => {
  const v = checkVerdict(rows("pass", "pass", "pass", "pass", "pass"));
  assert.equal(v.state, "safe");
  assert.equal(v.headline, "Safe to apply: all 5 checks passed");
  assert.equal(v.detail, "");
});

test("while lines are still to be picked, nothing is called safe: your side was not checked", () => {
  const v = checkVerdict(rows("pass", "pass", "warn"), { notes: 0, clashes: 1 });
  assert.equal(v.state, "choose");
  assert.equal(v.headline, "Choose which lines to keep");
  assert.match(
    v.detail,
    /^Nothing new fails with the change's lines\. Yours were not checked yet\./,
  );
  assert.equal(checkVerdict(rows("pass", "fail"), { notes: 0, clashes: 1 }).state, "held");
  assert.equal(checkVerdict(rows("pass", "running"), { notes: 0, clashes: 1 }).state, "checking");
  assert.equal(checkVerdict(rows("skip"), { notes: 0, clashes: 1 }).detail, "1 could not run");
  assert.equal(checkVerdict(rows("pass", "pass"), { notes: 0, clashes: 0 }).state, "safe");
});

test("an already-failing check is not a pass and not a block, and the headline does not count it against the change", () => {
  const v = checkVerdict(rows("pass", "pass", "pass", "skip", "warn", "pass"));
  assert.equal(v.state, "safe");
  assert.equal(v.headline, "Safe to apply: nothing new fails (4 passed, 1 already failing)");
  assert.doesNotMatch(v.headline, /\d+ of \d+/);
  assert.equal(
    v.detail,
    "1 already failing before this change, not caused by it · 1 could not run",
  );
});

test("a red check holds the change back and says how many failed", () => {
  const v = checkVerdict(rows("pass", "fail", "pass", "pass", "warn"));
  assert.equal(v.state, "held");
  assert.equal(v.headline, "Held back: this change fails 1 of 5 checks");
  assert.match(v.detail, /Apply is held/);
  assert.equal(
    checkVerdict(rows("fail", "fail", "pass")).headline,
    "Held back: this change fails 2 of 3 checks",
  );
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

test("with a note to read or a line to choose, the headline says that first, and not that it is safe", () => {
  const open = (notes: number, clashes: number, ...statuses: CheckStatus[]) =>
    checkVerdict(rows(...statuses), { notes, clashes });
  const v = open(1, 0, "pass", "pass", "skip");
  assert.equal(v.headline, "Before you apply: read the note");
  assert.equal(v.detail, "2 checks passed · 1 could not run");
  // What Apply goes by stays as it is.
  assert.deepEqual([v.state, v.open], ["safe", true]);
  assert.equal(open(2, 0, "pass").headline, "Before you apply: read the 2 notes");
  // Lines to choose come first, and say that your side was not checked (#678).
  const both = open(2, 1, "pass");
  assert.equal(both.headline, "Choose which lines to keep");
  assert.match(both.detail, /Yours were not checked yet/);
  assert.doesNotMatch(both.headline, /Safe to apply/);
  assert.deepEqual([both.state, both.open], ["choose", true]);
  assert.equal(open(1, 0, "skip").detail, "1 could not run");
  // A red or a running check comes before that.
  assert.match(open(1, 1, "pass", "fail").headline, /^Held back: /);
  assert.match(open(1, 0, "pass", "running").headline, /^Checking: /);
  assert.equal(open(1, 0, "pass", "fail").open, false);
  assert.equal(checkVerdict(rows("pass")).open, false);
});

test("the picture names what is red, what was already failing, what was already there, and what is waiting", () => {
  const tiles = pictureTiles(
    pictureOf(checkVerdict(rows("fail", "warn", "pass", "running", "skip"))),
  );
  assert.deepEqual(
    tiles.map((tile) => [tile.label, tile.value]),
    [
      ["Red", 1],
      ["Already failing", 1],
      ["Already there", 1],
      ["Waiting", 1],
    ],
  );
  assert.equal(pictureTiles(pictureOf(checkVerdict(rows("skip")))).length, 0);
});

test("a check that did not load is never said as safe, and does not read as still running", () => {
  const missing = { status: "running" as const, unloaded: true as const };
  const v = checkVerdict([...rows("pass", "pass", "skip"), missing, missing]);
  assert.equal(v.state, "reload");
  assert.equal(v.headline, "Reload the page to finish the checks");
  assert.equal(v.detail, "2 did not load · Your change stays staged · 1 could not run");
  assert.deepEqual([v.settled, v.running, v.total], [false, 0, 2]);
  assert.equal(checkStripState([...rows("pass"), missing]), "running", "Apply waits for it");
  // The others come in first, and a red one is said as red.
  assert.match(
    checkVerdict([...rows("pass", "running"), missing]).headline,
    /^Checking: 1 of 2 done/,
  );
  const held = checkVerdict([...rows("pass", "fail"), missing]);
  assert.equal(held.headline, "Held back: this change fails 1 of 2 checks");
  assert.equal(held.detail, "Apply is held until it is fixed. · 1 did not load");
  assert.equal(held.settled, true, "nothing more comes in on this page");
  // Lines still to be chosen come after it: the choice is made on a page that can check it.
  assert.equal(checkVerdict([...rows("pass"), missing], { notes: 0, clashes: 1 }).state, "reload");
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
  const map = {
    safe: "clear",
    choose: "clear",
    held: "failed",
    checking: "running",
    reload: "running",
  } as const;
  for (const statuses of cases) {
    assert.equal(
      map[checkVerdict(rows(...statuses)).state],
      checkStripState(rows(...statuses)),
      statuses.join(","),
    );
  }
});

test("the Apply button names what it writes", () => {
  assert.equal(applyLabel(1, false), "Apply 1 file");
  assert.equal(applyLabel(3, false), "Apply 3 files");
  assert.equal(applyLabel(1, true), "Keep this copy");
  assert.equal(applyLabel(4, true), "Keep this copy");
});

test("the Apply button is blocked for the same reasons the store refuses", () => {
  const open = { agentRunning: false, checks: "clear" as const, notes: 0, clashes: 0 };
  assert.equal(applyBlockReason(open), null);
  assert.equal(canApply("clear"), true);
  assert.equal(applyBlockReason({ ...open, agentRunning: true }), "Wait until this turn finishes");
  assert.equal(applyBlockReason({ ...open, checks: "running" }), "Waiting for the checks");
  assert.equal(applyBlockReason({ ...open, checks: null }), "Waiting for the checks");
  assert.equal(applyBlockReason({ ...open, checks: undefined }), "Waiting for the checks");
  assert.equal(applyBlockReason({ ...open, checks: "failed" }), "A check is red");
  assert.equal(applyBlockReason({ ...open, notes: 2 }), "Send or dismiss notes first");
  assert.equal(
    applyBlockReason({ ...open, notes: 2, clashes: 1 }),
    "Choose which lines to keep first",
  );
  for (const checks of ["running", "failed", null, undefined] as const) {
    assert.equal(canApply(checks), applyBlockReason({ ...open, checks }) === null);
  }
});

test("Apply anyway asks once, naming how many checks fail", () => {
  assert.equal(
    applyAnywayQuestion(2),
    "Apply with 2 failing checks? The change goes into your files as it is.",
  );
  assert.equal(
    applyAnywayQuestion(1),
    "Apply with 1 failing check? The change goes into your files as it is.",
  );
  assert.match(applyAnywayQuestion(0), /1 failing check\?/);
  assert.equal(
    applyAnywayQuestion(1, "Drops “Fix it”, which changes the same lines"),
    "Apply with 1 failing check? The change goes into your files as it is. Drops “Fix it”, which changes the same lines.",
  );
});

test("an applied change keeps how its checks stood, without the call to apply it", () => {
  const line = (counts: Partial<CheckPicture>) =>
    appliedLine({ red: 0, before: 0, fine: 0, waiting: 0, ...counts });
  assert.equal(line({ fine: 5 }), "Checked: all 5 checks passed");
  assert.equal(line({ fine: 1 }), "Checked: the 1 check passed");
  assert.equal(
    line({ fine: 4, before: 1 }),
    "Checked: nothing new fails (4 passed, 1 already failing)",
  );
  // Kept with Apply anyway, perhaps before the rest were in.
  assert.equal(line({ red: 1, fine: 3, waiting: 1 }), "Applied with 1 failing check");
  assert.equal(line({ red: 2, before: 1 }), "Applied with 2 failing checks");
  assert.equal(line({}), "Applied. There was nothing to check");
});
