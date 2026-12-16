import assert from "node:assert/strict";
import { test } from "node:test";
import { botChatSystem } from "./chat.ts";
import { FOLLOW_UPS, followUpRules, replyFollowUps } from "./follow-ups.ts";
import { privateSystem } from "./private-chat.ts";

test("a reply's suggestions come out of its text, each once, at most three", () => {
  const out = replyFollowUps(
    [
      "Here's your plan.",
      "",
      "[[ask: Turn this into a checklist]]",
      "[[ask:  Explain   step 2 ]]",
      "[[ask: turn this into a checklist]]",
      "[[ask: ]]",
      `[[ask: ${"x".repeat(FOLLOW_UPS.chars + 1)}]]`,
      "[[ask: Plan next week too]]",
      "[[ask: A fourth one]]",
    ].join("\n"),
  );
  assert.equal(out.text, "Here's your plan.");
  assert.deepEqual(out.asks, [
    "Turn this into a checklist",
    "Explain step 2",
    "Plan next week too",
  ]);
});

test("a suggestion may name code that contains a bracket", () => {
  const out = replyFollowUps("The bug is the index.\n[[ask: Why use arr[0]?]]\n[[ask: Compare a] and b]]");
  assert.equal(out.text, "The bug is the index.");
  assert.deepEqual(out.asks, ["Why use arr[0]?", "Compare a] and b"]);
});

test("an open task-list box is a suggestion when the reply has no ask markers", () => {
  const out = replyFollowUps(
    ["I would do two things.", "", "- [ ] Add a test for an empty cart", "- [x] Already started", "- [ ] Add a test for an empty cart", `- [ ] ${"y".repeat(FOLLOW_UPS.chars + 1)}`, "- [ ] Round half cents up"].join("\n"),
  );
  assert.match(out.text, /Add a test for an empty cart/);
  assert.deepEqual(out.asks, ["Add a test for an empty cart", "Round half cents up"]);
  const marked = replyFollowUps("- [ ] Add a test\n[[ask: Why that test?]]");
  assert.deepEqual(marked.asks, ["Why that test?"]);
  const sample = replyFollowUps("A sample:\n\n```\n- [ ] not a task\n```\n\n- [ ] Add the test");
  assert.deepEqual(sample.asks, ["Add the test"]);
});

test("markers inside a line leave the line, and a reply without any is untouched", () => {
  assert.deepEqual(replyFollowUps("Done. [[ask: What next?]] [[ask: Why?]]"), {
    text: "Done.",
    asks: ["What next?", "Why?"],
  });
  assert.deepEqual(replyFollowUps("- [[ask: Show #7]]\nCI is green."), {
    text: "CI is green.",
    asks: ["Show #7"],
  });
  const plain = "Use `arr[0]` and [[go:editor]]\n\n  indented";
  assert.deepEqual(replyFollowUps(plain), { text: plain, asks: [] });
});

test("both chats tell the model how to suggest what to ask next", () => {
  assert.match(followUpRules(["A", "B"]), /\[\[ask: A\]\] \[\[ask: B\]\]/);
  assert.match(privateSystem("2026-11-19"), /\[\[ask: Turn this into a checklist\]\]/);
  assert.match(botChatSystem("acme/shop", "2026-11-19"), /\[\[ask: Send that as a task\]\]/);
});
