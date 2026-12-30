import assert from "node:assert/strict";
import { test } from "node:test";
import { handoffView, IDLE_COMPOSER, type ComposerStatus } from "./composer-status.ts";

const at = (over: Partial<ComposerStatus>): ComposerStatus => ({
  ...IDLE_COMPOSER,
  replies: 4,
  ...over,
});
const states = (s: ComposerStatus, since = 4, ended: "applied" | "discarded" | null = null) =>
  handoffView(s, since, ended).steps.map((step) => step.state);

test("a hand-off is followed from Composer starting to the person's Apply", () => {
  // Not started yet.
  let view = handoffView(at({}), 4);
  assert.equal(view.stage, "sent");
  assert.deepEqual(states(at({})), ["done", "active", "todo", "todo"]);

  view = handoffView(at({ running: true }), 4);
  assert.equal(view.stage, "working");
  assert.equal(view.title, "Composer is making the change…");

  // Staged, checks not done.
  view = handoffView(at({ staged: ["src/a.ts", "src/b.ts"], checks: "running" }), 4);
  assert.equal(view.stage, "checking");
  assert.equal(view.title, "Checking the change to 2 files…");
  assert.deepEqual(states(at({ staged: ["a"], checks: null })), ["done", "done", "active", "todo"]);

  view = handoffView(at({ staged: ["src/a.ts"], checks: "clear", replies: 5 }), 4);
  assert.equal(view.stage, "ready");
  assert.equal(view.title, "Ready: 1 file changed and checked, safe to apply.");
  assert.deepEqual(states(at({ staged: ["a"], checks: "clear" })), [
    "done",
    "done",
    "done",
    "active",
  ]);

  view = handoffView(at({ replies: 5 }), 4, "applied");
  assert.equal(view.stage, "applied");
  assert.deepEqual(states(at({}), 4, "applied"), ["done", "done", "done", "done"]);
  assert.equal(handoffView(at({}), 4, "discarded").stage, "discarded");
});

test("what goes wrong is said, and stops the steps where it did", () => {
  const failed = at({ staged: ["a"], checks: "failed", detail: "Types: 'x' is not a number" });
  assert.equal(handoffView(failed, 4).stage, "failed");
  assert.equal(
    handoffView(failed, 4).title,
    "A check failed on the change: Types: 'x' is not a number",
  );
  assert.deepEqual(states(failed), ["done", "done", "failed", "todo"]);

  const notes = at({ staged: ["a", "b"], checks: "clear", notes: 2 });
  assert.equal(handoffView(notes, 4).stage, "notes");
  assert.equal(handoffView(notes, 4).title, "Ready, with 2 notes from Composer to read first.");

  const choose = handoffView(at({ staged: ["a", "b"], checks: "clear", notes: 1, choices: 1 }), 4);
  assert.equal(choose.stage, "choose");
  assert.equal(choose.title, "Ready, once you choose which lines to keep in 1 file.");

  const blocked = at({ blocked: "Sign in to run Composer." });
  assert.equal(handoffView(blocked, 4).stage, "blocked");
  assert.equal(handoffView(blocked, 4).title, "Sign in to run Composer.");
  assert.deepEqual(states(blocked), ["failed", "todo", "todo", "todo"]);
});

test("while another change is on screen the bot says so, and calls it neither ready nor failed", () => {
  // Its own files count again once it is back on screen.
  const aside = at({ aside: true, checks: "clear", replies: 5, latest: "Done." });
  assert.equal(handoffView(aside, 4).stage, "aside");
  assert.equal(handoffView(aside, 4).title, "The change is made. Another one is on screen now.");
  assert.deepEqual(states(aside), ["done", "done", "todo", "todo"]);
  assert.equal(handoffView({ ...aside, checks: "failed" }, 4).stage, "aside");
  assert.equal(handoffView({ ...aside, running: true }, 4).stage, "working");
});

test("a change settled in Composer itself is over for the bot too, and waits again after an Undo", () => {
  const settled = at({ replies: 5, latest: "I raised it.", ended: "applied" });
  assert.equal(handoffView(settled, 4).stage, "applied");
  assert.deepEqual(states(settled), ["done", "done", "done", "done"]);
  assert.equal(handoffView({ ...settled, ended: "discarded" }, 4).stage, "discarded");
  // What the chat says goes before what was pressed here, and what was pressed is left once the chat is cleared.
  assert.equal(handoffView(settled, 4, "discarded").stage, "applied");
  assert.equal(handoffView({ ...settled, ended: null }, 4, "applied").stage, "applied");
  // The same task handed over again: how it ended the time before is not how it stands now.
  const anew = at({ ended: "discarded" });
  assert.equal(handoffView(anew, 4).stage, "sent");
  assert.equal(handoffView({ ...anew, running: true }, 4).stage, "working");
  assert.equal(handoffView({ ...anew, blocked: "Sign in to run Composer." }, 4).stage, "blocked");
  // Applied here, then undone: it is there to apply again, on screen or not.
  const again = at({ staged: ["a"], checks: "clear", replies: 5 });
  assert.equal(handoffView(again, 4, "applied").stage, "ready");
  assert.equal(handoffView(at({ aside: true }), 4, "applied").stage, "aside");
});

test("Composer answering without a change is told apart from not having started", () => {
  // A reply from before the hand-off is not its answer.
  assert.equal(handoffView(at({ latest: "Old reply" }), 4).stage, "sent");
  const answered = at({ replies: 5, latest: "Nothing to change: it already works." });
  assert.equal(handoffView(answered, 4).stage, "answered");
  assert.equal(
    handoffView(answered, 4).title,
    "Composer answered: Nothing to change: it already works.",
  );
  assert.equal(
    handoffView(at({ replies: 5 }), 4).title,
    "Composer finished without changing a file.",
  );
});
