import assert from "node:assert/strict";
import { test } from "node:test";
import { composerVerb, nextAction } from "./next-action.ts";

test("nextAction prefers confirm workers over a single build", () => {
  const next = nextAction({
    running: false,
    awaiting: true,
    pending: 0,
    workerCount: 2,
    crewModels: 2,
    models: ["Claude", "GPT"],
    messages: 4,
  });
  assert.equal(next.kind, "workers");
});

test("nextAction names the two models a crew could have, and one model alone asks for none", () => {
  const idle = {
    running: false,
    awaiting: false,
    pending: 0,
    workerCount: 0,
    crewModels: 1,
    messages: 2,
  };
  const next = nextAction({ ...idle, models: ["Gemini", "GPT", "Claude"] });
  assert.equal(next.kind, "crew");
  assert.equal(next.title, "Put Gemini and GPT on this project");
  assert.equal(nextAction({ ...idle, models: ["Claude"] }).kind, "compose");
  assert.equal(nextAction({ ...idle, models: [] }).kind, "compose");
});

test("nextAction offers to send what was applied, once nothing else waits", () => {
  const applied = {
    running: false,
    awaiting: false,
    pending: 0,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude", "GPT"],
    messages: 4,
    unsent: 2,
  };
  const next = nextAction(applied);
  assert.equal(next.kind, "send");
  assert.equal(next.title, "Not on GitHub yet: 2 files");
  assert.equal(nextAction({ ...applied, unsent: 1 }).title, "Not on GitHub yet: 1 file");
  // The box's own button stays Plan or Iterate: a click there must not leave for GitHub.
  assert.equal(composerVerb(next.kind, true, next.altKind), null);
  assert.equal(nextAction({ ...applied, unsent: 0 }).kind, "crew");
  assert.equal(nextAction({ ...applied, awaiting: true }).kind, "build");
  assert.equal(nextAction({ ...applied, pending: 1, checks: "clear" }).kind, "reviewer");
});

test("nextAction offers no review where no model could make one", () => {
  const clear = {
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: [],
    messages: 4,
    checks: "clear" as const,
    verdict: "Safe to apply: all 5 checks passed",
  };
  assert.equal(nextAction(clear).kind, "reviewer");
  const next = nextAction({ ...clear, noReviewer: true });
  assert.equal(next.kind, "apply");
  assert.equal(next.title, "Safe to apply: all 5 checks passed");
  assert.equal(composerVerb(next.kind, true, next.altKind), "apply");
});

test("nextAction offers a reviewer pass on staged diffs", () => {
  const next = nextAction({
    running: false,
    awaiting: false,
    pending: 2,
    workerCount: 0,
    crewModels: 2,
    models: ["Claude", "GPT"],
    messages: 4,
    noteCount: 0,
    reviewerLabel: "GPT",
  });
  assert.equal(next.kind, "reviewer");
  assert.match(next.title, /GPT/);
});

test("nextAction sends notes instead of applying", () => {
  const next = nextAction({
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 2,
    models: ["Claude", "GPT"],
    messages: 4,
    noteCount: 2,
  });
  assert.equal(next.kind, "notes");
});

test("nextAction asks which lines to keep before anything else about a staged diff", () => {
  const open = {
    running: false,
    awaiting: false,
    pending: 2,
    workerCount: 0,
    crewModels: 2,
    models: ["Claude", "GPT"],
    messages: 4,
    clash: "notes.txt also changed at line 3 while this change waited.",
  };
  for (const more of [
    {},
    { noteCount: 2 },
    { checks: "clear" as const },
    { checks: "failed" as const },
  ]) {
    const next = nextAction({ ...open, ...more });
    assert.equal(next.kind, "review");
    assert.match(next.title, /which lines to keep/);
    assert.equal(next.detail, open.clash);
    // The composer's own button is not Apply meanwhile.
    assert.equal(composerVerb(next.kind, true, next.altKind), null);
  }
  assert.equal(nextAction({ ...open, running: true }).kind, "wait");
});

test("nextAction reviews a clear diff once, then applies", () => {
  const base = {
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 4,
    checks: "clear" as const,
  };
  const before = nextAction(base);
  assert.equal(before.kind, "reviewer");
  assert.equal(before.cta, "Review");
  assert.equal(before.altKind, "apply");
  const after = nextAction({ ...base, reviewed: true });
  assert.equal(after.kind, "apply");
  assert.equal(after.cta, "Apply");
});

test("nextAction offers to send a failed check back, or apply and remember it", () => {
  const next = nextAction({
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 4,
    checks: "failed",
  });
  assert.equal(next.kind, "fix");
  assert.equal(next.cta, "Send back");
  assert.equal(next.altKind, "apply");
  assert.equal(next.altCta, "Apply anyway");
});

test("with the checks in, skipping the review is Apply now, not Apply anyway", () => {
  const clear = {
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 4,
    checks: "clear" as const,
  };
  const next = nextAction(clear);
  assert.equal(next.kind, "reviewer");
  assert.equal(next.cta, "Review");
  assert.equal(next.altKind, "apply");
  assert.equal(next.altCta, "Apply now");
});

test("what goes with the change is said first, and the button says Keep", () => {
  const drops = "Drops “Fix login”, which changes the same lines";
  const verdict = "Safe to apply: all 5 checks passed";
  const clear = {
    running: false,
    awaiting: false,
    pending: 2,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 4,
    checks: "clear" as const,
    verdict,
    drops,
  };
  const review = nextAction(clear);
  assert.equal(review.title, `${drops}. ${verdict}. Review the diff?`);
  assert.equal(review.altCta, "Keep now");
  // Green is for the checks: what is lost is not part of what they say.
  assert.equal(review.tone, undefined);

  const apply = nextAction({ ...clear, reviewed: true });
  assert.deepEqual([apply.title, apply.cta], [`${drops}. ${verdict}`, "Keep this"]);
  assert.equal(
    nextAction({ ...clear, reviewed: true, verdict: undefined }).title,
    `${drops}. Apply 2 staged files`,
  );
  assert.match(nextAction({ ...clear, checks: "failed" }).detail, /failure\. Drops “Fix login”/);

  const alone = nextAction({ ...clear, reviewed: true, drops: null });
  assert.deepEqual([alone.title, alone.tone, alone.cta], [verdict, "ok", "Apply"]);
});

test("nextAction keeps reviewing while checks are still running", () => {
  const next = nextAction({
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 4,
    checks: "running",
  });
  assert.equal(next.kind, "review");
});

test("nextAction says the check verdict itself once the checks are in, not a second vaguer line", () => {
  const base = {
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 3,
    noteCount: 0,
  };
  const safe = nextAction({
    ...base,
    checks: "clear",
    verdict: "Safe to apply: all 5 checks passed",
  });
  assert.equal(safe.kind, "reviewer");
  assert.equal(safe.title, "Safe to apply: all 5 checks passed. Review the diff?");
  assert.equal(safe.tone, "ok");
  const held = nextAction({
    ...base,
    checks: "failed",
    verdict: "Held back: this change fails 2 of 6 checks",
  });
  assert.equal(held.kind, "fix");
  assert.equal(held.title, "Held back: this change fails 2 of 6 checks");
  assert.equal(held.tone, "danger");
  assert.equal(held.altCta, "Apply anyway");
  const applied = nextAction({
    ...base,
    checks: "clear",
    reviewed: true,
    verdict: "Safe to apply: all 5 checks passed",
  });
  assert.equal(applied.kind, "apply");
  assert.equal(applied.title, "Safe to apply: all 5 checks passed");
});

test("nextAction keeps its own words when there is no verdict yet", () => {
  const base = {
    running: false,
    awaiting: false,
    pending: 1,
    workerCount: 0,
    crewModels: 1,
    models: ["Claude"],
    messages: 3,
    noteCount: 0,
  };
  const safe = nextAction({ ...base, checks: "clear" });
  assert.equal(safe.title, "Checks done. Review the diff?");
  assert.equal(safe.tone, undefined);
});

test("composerVerb is Build it, Send back, or Apply, and only when the box is empty", () => {
  assert.equal(composerVerb("build", true), "build");
  assert.equal(composerVerb("fix", true), "fix");
  assert.equal(composerVerb("apply", true), "apply");
  assert.equal(composerVerb("reviewer", true, "apply"), "apply");
  assert.equal(composerVerb("reviewer", true), null);
  assert.equal(composerVerb("build", false), null);
  assert.equal(composerVerb("workers", true), null);
  assert.equal(composerVerb("notes", true), null);
  assert.equal(composerVerb("review", true), null);
  assert.equal(composerVerb("compose", true), null);
  assert.equal(composerVerb("wait", true), null);
  assert.equal(composerVerb("crew", true), null);
});
