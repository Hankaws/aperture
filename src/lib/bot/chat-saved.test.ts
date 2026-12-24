import assert from "node:assert/strict";
import { test } from "node:test";
import {
  KEEP,
  droppedBy,
  fitEntries,
  lastLineOf,
  mergeChats,
  MAX_VERSIONS,
  rewindTo,
  savedEntries,
  showVersion,
  withVersion,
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
    // A new id, and without the attachment: only its name was kept. What it replaced is a version.
    {
      id: "n1",
      role: "user",
      text: "A better second question",
      versions: { others: [chat.slice(2)], at: 1 },
    },
  ]);
  assert.deepEqual(rewindTo(chat, "u1", "Again", "n2"), [
    { id: "n2", role: "user", text: "Again", versions: { others: [chat], at: 1 } },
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

test("an edit or a new answer keeps what it replaced, and each version can be shown again", () => {
  const chat: Entry[] = [
    { id: "u1", role: "user", text: "Plan a trip" },
    { id: "a1", role: "assistant", text: "Rome" },
  ];
  // Regenerate: the answer is replaced, the old one kept.
  const two = withVersion(chat, 1, [{ id: "a2", role: "assistant", text: "Lisbon" }]);
  assert.deepEqual(two[1], {
    id: "a2",
    role: "assistant",
    text: "Lisbon",
    versions: { others: [[{ id: "a1", role: "assistant", text: "Rome" }]], at: 1 },
  });
  // Back to the first: it is shown, and the newer one is kept beside it, in its place.
  const back = showVersion(two, 1, 0);
  assert.deepEqual(back[1], {
    id: "a1",
    role: "assistant",
    text: "Rome",
    versions: { others: [[{ id: "a2", role: "assistant", text: "Lisbon" }]], at: 0 },
  });
  assert.deepEqual(showVersion(back, 1, 1), two);
  // An edit takes what followed with it, and showing the old question brings its answers back.
  const asked: Entry[] = [...two, { id: "u2", role: "user", text: "Cheaper?" }];
  const edited = rewindTo(asked, "u1", "Plan a weekend", "u9")!;
  assert.equal(edited.length, 1);
  const old = showVersion(edited, 0, 0);
  assert.deepEqual(
    old.map((e) => e.id),
    ["u1", "a2", "u2"],
  );
  // A version kept inside another loses its own versions: one level, so it stays small.
  assert.equal(old[1]!.versions, undefined);
  // Out of range, or no versions: as it was.
  assert.equal(showVersion(two, 1, 5), two);
  assert.equal(showVersion(chat, 0, 0), chat);
});

test("an answer that never came is not kept as a version, only the ones it had", () => {
  const asked: Entry = { id: "u1", role: "user", text: "Plan a trip" };
  const failed: Entry = { id: "e1", role: "assistant", text: "Grok is busy", error: true };
  const answer: Entry = { id: "a2", role: "assistant", text: "Lisbon" };
  assert.deepEqual(withVersion([asked, failed], 1, [answer]), [asked, answer]);
  // Written again, and that failed: the earlier answer is still there once another one comes.
  const rome: Entry = { id: "a1", role: "assistant", text: "Rome" };
  const again = withVersion([asked, rome], 1, [failed]);
  assert.deepEqual(withVersion(again, 1, [answer]), [
    asked,
    { ...answer, versions: { others: [[rome]], at: 1 } },
  ]);
});

test("an entry keeps at most five versions, the oldest going first", () => {
  let chat: Entry[] = [{ id: "a0", role: "assistant", text: "0" }];
  for (let n = 1; n <= 7; n++)
    chat = withVersion(chat, 0, [{ id: `a${n}`, role: "assistant", text: String(n) }]);
  const versions = chat[0]!.versions!;
  assert.equal(versions.others.length, MAX_VERSIONS - 1);
  assert.equal(versions.at, MAX_VERSIONS - 1);
  assert.deepEqual(
    versions.others.map((tail) => tail[0]!.text),
    ["3", "4", "5", "6"],
  );
});

test("versions are saved and read back, and what does not fit them is dropped", () => {
  const chat = withVersion([{ id: "a1", role: "assistant", text: "Rome" }], 0, [
    { id: "a2", role: "assistant", text: "Lisbon" },
  ]);
  assert.deepEqual(savedEntries(JSON.parse(JSON.stringify(chat))), chat);
  const odd = savedEntries([
    {
      id: "a2",
      role: "assistant",
      text: "Lisbon",
      versions: {
        others: [
          [{ id: "a1", role: "assistant", text: "Rome", versions: { others: [[]], at: 0 } }],
          "x",
          [],
        ],
        at: 9,
      },
    },
  ]);
  // The nested versions, the junk and the empty one go; a place out of range becomes the last.
  assert.deepEqual(odd[0]!.versions, {
    others: [[{ id: "a1", role: "assistant", text: "Rome" }]],
    at: 1,
  });
  const plain = savedEntries([{ id: "u", role: "user", text: "x", versions: "no" }]);
  assert.equal(plain[0]!.versions, undefined);
});
