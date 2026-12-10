import assert from "node:assert/strict";
import { test } from "node:test";
import {
  KEEP,
  droppedBy,
  fitEntries,
  lastLineOf,
  mergeChats,
  rewindTo,
  savedEntries,
  type Entry,
} from "./chat-saved.ts";

test("a well-formed chat reads back as it was saved", () => {
  const chat = [
    { id: "a", role: "user", text: "What's broken?" },
    {
      id: "b",
      role: "assistant",
      text: "Main is green.",
      looked: ["open issues", "CI on main"],
      cards: [
        { number: 7, task: "Show prices in dollars" },
        { title: "Currency", task: "Add a currency setting", dismissed: true },
        {
          number: 9,
          task: "Fix rounding",
          sent: {
            number: 9,
            url: "https://github.com/acme/shop/issues/9",
            at: "2026-10-09T10:00:00Z",
          },
        },
      ],
    },
    { id: "c", role: "assistant", text: "No model key.", error: true },
  ];
  assert.deepEqual(savedEntries(chat), chat);
});

test("what an older page or a hand edit left is dropped, not rendered", () => {
  const read = savedEntries([
    null,
    "text",
    { id: "a", role: "user" },
    { id: 1, role: "user", text: "x" },
    { id: "b", role: "system", text: "x" },
    {
      id: "c",
      role: "assistant",
      text: "ok",
      looked: "CI",
      cards: [
        null,
        { number: 7 },
        { number: "7", title: 3, task: "keep the task", sent: true, dismissed: "yes" },
        { number: 8, task: "half-sent", sent: { number: 8, url: 5, at: "now" } },
      ],
      error: "true",
    },
  ]);
  assert.deepEqual(read, [
    {
      id: "c",
      role: "assistant",
      text: "ok",
      cards: [{ task: "keep the task" }, { number: 8, task: "half-sent" }],
    },
  ]);
  assert.deepEqual(savedEntries({ entries: [] }), []);
  assert.deepEqual(savedEntries(null), []);
});

test("only the newest entries are kept", () => {
  const many = Array.from({ length: KEEP + 5 }, (_, i) => ({
    id: `${i}`,
    role: "user",
    text: "x",
  }));
  const kept = savedEntries(many);
  assert.equal(kept.length, KEEP);
  assert.equal(kept[0]!.id, "5");
});

test("the roster's line is the last thing said, and a kept chat fits its size", () => {
  assert.equal(lastLineOf([]), "");
  assert.equal(
    lastLineOf([{ id: "a", role: "user", text: "What's   **broken**\nright now?" }]),
    "You: What's broken right now?",
  );
  assert.equal(
    lastLineOf([{ id: "b", role: "assistant", text: "`main` is green" }]),
    "main is green",
  );
  const big: Entry[] = Array.from({ length: 10 }, (_, i) => ({
    id: String(i),
    role: "user",
    text: "x".repeat(1000),
  }));
  const kept = fitEntries(big, 3500);
  assert.ok(JSON.stringify(kept).length <= 3500);
  assert.equal(kept.at(-1)!.id, "9");
  assert.ok(kept.length >= 2 && kept.length < 10);
});

test("a fitted chat's JSON is within the limit exactly as measured", () => {
  const big: Entry[] = Array.from({ length: 5 }, (_, i) => ({
    id: String(i),
    role: "user",
    text: "y".repeat(100),
  }));
  for (const max of [0, 50, 200, 300, 600, 10_000]) {
    const kept = fitEntries(big, max);
    assert.ok(JSON.stringify(kept).length <= max || kept.length === 0, `max ${max}`);
    // The next older entry would not have fitted.
    const one = fitEntries(big, max).length;
    if (one < 5) assert.ok(JSON.stringify(big.slice(-(one + 1))).length > max);
  }
});

test("the account's copy wins, and what was said since opening is kept after it", () => {
  const e = (id: string): Entry => ({ id, role: "user", text: id });
  const kept = [e("a"), e("b"), e("c")];
  // Opened with an old local copy (a, x); said "n" before the account's copy came.
  assert.deepEqual(
    mergeChats(kept, [e("a"), e("x"), e("n")], new Set(["a", "x"])).map((x) => x.id),
    ["a", "b", "c", "n"],
  );
  // A cleared account copy stays cleared: the old local entries do not come back.
  assert.deepEqual(mergeChats([], [e("a"), e("x")], new Set(["a", "x"])), []);
});

test("a report keeps the id of the task it reports, and nothing else passes for one", () => {
  const read = savedEntries([
    { id: "r", role: "assistant", text: "Done.", report: 101 },
    { id: "s", role: "assistant", text: "x", report: "101" },
  ]);
  assert.deepEqual(read, [
    { id: "r", role: "assistant", text: "Done.", report: 101 },
    { id: "s", role: "assistant", text: "x" },
  ]);
});

test("rewinding to a message of the person's says it again and drops everything after it", () => {
  const chat: Entry[] = [
    { id: "u1", role: "user", text: "First question" },
    { id: "a1", role: "assistant", text: "First answer" },
    { id: "u2", role: "user", text: "Second question", files: ["notes.txt"] },
    { id: "a2", role: "assistant", text: "Second answer" },
    { id: "u3", role: "user", text: "Third" },
  ];
  assert.deepEqual(rewindTo(chat, "u2", "  A better second question ", "n1"), [
    { id: "u1", role: "user", text: "First question" },
    { id: "a1", role: "assistant", text: "First answer" },
    // A new id, and without the attachment: only its name was kept.
    { id: "n1", role: "user", text: "A better second question" },
  ]);
  assert.deepEqual(rewindTo(chat, "u1", "Again", "n2"), [
    { id: "n2", role: "user", text: "Again" },
  ]);
  assert.equal(droppedBy(chat, "u2"), 2);
  assert.equal(droppedBy(chat, "u3"), 0);
  // Not the person's message, no such message, or nothing to say: no rewind.
  assert.equal(rewindTo(chat, "a1", "x", "n3"), null);
  assert.equal(rewindTo(chat, "gone", "x", "n3"), null);
  assert.equal(rewindTo(chat, "u2", "   ", "n3"), null);
  assert.equal(droppedBy(chat, "gone"), 0);
  // The conversation it was given is left as it was.
  assert.equal(chat.length, 5);
});
