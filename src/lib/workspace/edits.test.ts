import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachNotesToPending,
  ownEditIds,
  selectionNow,
  settledBy,
  shownSelection,
  waitAgain,
  withoutUnchanged,
} from "./edits.ts";
import type { ChatMessage, ProposedEdit } from "./types.ts";

const pending: ProposedEdit = {
  id: "e1",
  path: "src/a.ts",
  oldText: "a",
  newText: "b",
  description: "x",
  status: "pending",
};

test("attachNotesToPending writes onto the host message", () => {
  const messages: ChatMessage[] = [
    { id: "m1", role: "assistant", content: "done", createdAt: 1, edits: [pending] },
  ];
  const patches = attachNotesToPending(messages, [
    { ...pending, notes: [{ id: "n1", excerpt: "b", type: "add", text: "looks off" }] },
  ]);
  assert.equal(patches[0]?.id, "m1");
  assert.equal(patches[0]?.edits[0]?.notes?.[0]?.text, "looks off");
});

const chat = (...edits: ProposedEdit[]): ChatMessage[] =>
  edits.map((edit, i) => ({
    id: `m${i + 1}`,
    role: "assistant",
    content: "",
    createdAt: i,
    edits: [edit],
  }));

test("a review's note is on the last waiting edit of the file, on the copy it reviewed", () => {
  const messages = chat(
    { ...pending, id: "first", copyId: "cp_a" },
    { ...pending, id: "second", copyId: "cp_a", newText: "c" },
    { ...pending, id: "other copy", copyId: "cp_b" },
    { ...pending, id: "applied", copyId: "cp_a", status: "applied" },
  );
  const notes: ProposedEdit["notes"] = [{ id: "n1", excerpt: "c", type: "add", text: "looks off" }];
  const noted = (copyId: string | undefined) =>
    attachNotesToPending(messages, [{ ...pending, copyId, notes }]).map((patch) => patch.id);
  assert.deepEqual(noted("cp_a"), ["m2"]);
  assert.deepEqual(noted("cp_b"), ["m3"]);
  assert.deepEqual(noted(undefined), []);
});

test("ownEditIds gives every turn's edits ids of their own, the same in each update of the turn", () => {
  const raw = { ...pending, id: "edit_1_src/a.ts" };
  const first = ownEditIds("a_1");
  const id = first([raw])[0]!.id;
  assert.notEqual(id, raw.id);
  assert.equal(first([{ ...raw, newText: "bb" }])[0]!.id, id, "a later update of the same edit");
  const more = first([{ ...raw, id: "edit_2_src/b.ts", path: "src/b.ts" }, raw]);
  assert.equal(more[1]!.id, id);
  assert.notEqual(more[0]!.id, id);
  assert.notEqual(ownEditIds("a_2")([raw])[0]!.id, id, "the next turn");
});

test("ownEditIds leaves an edit that comes back as it was sent, and renames a revised one", () => {
  const names = ownEditIds("a_2", [pending]);
  assert.equal(names([pending])[0], pending);
  assert.notEqual(names([{ ...pending, newText: "c" }])[0]!.id, pending.id);
});

test("applying an edit settles those to the same file that waited before it on its copy", () => {
  const messages = chat(
    { ...pending, id: "decided", status: "rejected" },
    { ...pending, id: "first" },
    { ...pending, id: "copy", copyId: "cp_b" },
    { ...pending, id: "elsewhere", path: "src/b.ts" },
    { ...pending, id: "second" },
    { ...pending, id: "third" },
  );
  assert.deepEqual(settledBy(messages, { ...pending, id: "second" }), ["first", "second"]);
  assert.deepEqual(settledBy(messages, { ...pending, id: "first" }), ["first"]);
  assert.deepEqual(settledBy(messages, { ...pending, id: "copy", copyId: "cp_b" }), ["copy"]);
});

test("an edit made on one that is undone holds it, from what that one was made on", () => {
  const first = { ...pending, id: "first", oldText: "one\ntwo\nthree", newText: "ONE\ntwo\nthree" };
  // Made once the first was applied, and "two" typed in.
  const later = {
    ...pending,
    id: "later",
    oldText: "ONE\ntwo, typed\nthree",
    newText: "ONE\ntwo, typed\nTHREE",
  };
  const elsewhere = { ...later, id: "elsewhere", path: "src/b.ts" };
  const copy = { ...later, id: "copy", copyId: "cp_b" };
  // Nothing about the files here: only the edits.
  const again = (was: ChatMessage[], messages: ChatMessage[]) =>
    waitAgain({ messages: was, files: {} }, { messages, files: {} });
  const undo = (applied: ProposedEdit, ...waiting: ProposedEdit[]) =>
    again(chat({ ...applied, status: "applied" }, ...waiting), chat(applied, ...waiting));
  assert.deepEqual(
    undo(first, later, elsewhere, copy),
    chat(first, { ...later, oldText: "one\ntwo, typed\nthree" }, elsewhere, copy),
  );
  // Typed over since: what is the first's is no longer to be told.
  const over = { ...later, oldText: "ONE, typed\ntwo\nthree" };
  assert.deepEqual(undo(first, over), chat(first, over));
  // Waiting all along: it was not made on the first, though it is in the same file.
  assert.deepEqual(again(chat(first, later), chat(first, later)), chat(first, later));
  // Undone after the first, which waits already: made on it, too.
  assert.deepEqual(
    again(chat(first, { ...later, status: "applied" }), chat(first, later)),
    chat(first, { ...later, oldText: "one\ntwo, typed\nthree" }),
  );
  // Undone with the first, as they were applied: it holds that one already.
  const both = { ...later, oldText: first.oldText };
  const applied = [first, both].map((edit) => ({ ...edit, status: "applied" as const }));
  assert.deepEqual(again(chat(...applied), chat(first, both)), chat(first, both));
});

test("Apply gives after an undo what it would have given before, line by line", () => {
  const made = { ...pending, id: "made", oldText: "one\ntwo", newText: "one\nadded\ntwo" };
  const path = made.path;
  // Typed right below the change: on the file without it, both are at the same place.
  const was = { [path]: "one\nadded\ntyped\ntwo" };
  const now = { [path]: "one\ntyped\ntwo" };
  const applied: ProposedEdit = { ...made, status: "applied" };
  const undo = (before: ProposedEdit[], after: ProposedEdit[], files = now) =>
    waitAgain({ messages: chat(...before), files: was }, { messages: chat(...after), files })
      .flatMap((message) => message.edits!)
      .map(({ oldText, newText }) => [oldText, newText]);
  const whole = [now[path], was[path]];
  assert.deepEqual(undo([applied], [made]), [whole]);
  // One that waits on top of it, on screen all along: it gives what it showed, and holds both.
  const top = { ...pending, id: "top", oldText: made.newText, newText: "one\nadded\ntwo\nlast" };
  assert.deepEqual(undo([applied, top], [made, top]), [
    [made.oldText, made.newText],
    [now[path], "one\nadded\ntyped\ntwo\nlast"],
  ]);
  // One below it that waits already: the change shows from here on, and holds that one too.
  const below = { ...pending, id: "below", oldText: "one\ntwo", newText: "ONE\ntwo" };
  assert.deepEqual(undo([below, applied], [below, made]), [
    [below.oldText, below.newText],
    [now[path], "ONE\nadded\ntyped\ntwo"],
  ]);
  // Another copy's change to the file is as it was.
  const copy = { ...made, id: "copy", copyId: "cp_b" };
  assert.deepEqual(undo([applied, copy], [made, copy]), [whole, [copy.oldText, copy.newText]]);
  // Taken out by hand before the undo: all of it is offered again.
  assert.deepEqual(undo([applied], [made], was), [[made.oldText, made.newText]]);
  // Two sides of one line to choose from: that stays a choice.
  const over = { ...top, oldText: "one\nadded\ntwo", newText: "one\nadded\nTWO" };
  const typedOver = { [path]: "one\nadded\ntwo, typed" };
  assert.deepEqual(
    waitAgain(
      { messages: chat(applied, over), files: typedOver },
      { messages: chat(made, over), files: { [path]: "one\ntwo, typed" } },
    )[1]!.edits![0],
    { ...over, oldText: "one\ntwo" },
  );
});

test("withoutUnchanged drops what came back as it was sent, and keeps a revised one", () => {
  assert.deepEqual(withoutUnchanged([pending], [pending]), []);
  const revised = { ...pending, newText: "c" };
  assert.deepEqual(withoutUnchanged([revised], [pending]), [revised]);
  assert.deepEqual(withoutUnchanged([pending], []), [pending]);
});

test("what the editor said is selected counts only while the open file has it", () => {
  const files = { "a.ts": "one\ntwo\nthree\nfour", "b.ts": "one\ntwo\n" };
  const at = (text: string, fromLine: number, toLine: number) => ({
    path: "a.ts",
    text,
    fromLine,
    toLine,
  });
  const now = (selection: ReturnType<typeof at> | null, was: Record<string, string> = {}) =>
    selectionNow({ selection, activePath: "a.ts", files: { ...files, ...was } });
  // Whole lines, with the end of the last one, as dragging to the start of the next gives them.
  for (const selection of [at("two\nthree\n", 2, 3), at("wo\nth", 2, 3), at("four", 4, 4)])
    assert.equal(now(selection), selection);
  assert.equal(now(null), null);
  // Another file is open, though it has the same lines.
  const left = at("two", 2, 2);
  assert.equal(selectionNow({ selection: left, activePath: "b.ts", files }), null);
  assert.equal(selectionNow({ selection: left, activePath: null, files }), null);
  // The lines were changed, or moved, or the file is gone.
  assert.equal(now(left, { "a.ts": "one\n2\n" }), null);
  assert.equal(now(left, { "a.ts": "zero\none\ntwo\n" }), null);
  assert.equal(selectionNow({ selection: left, activePath: "a.ts", files: {} }), null);
  // The editor ends lines its own way, also in a file from Windows that nobody has typed in.
  assert.equal(now(at("two\nthree", 2, 3), { "a.ts": "one\r\ntwo\r\nthree\r\n" })?.fromLine, 2);
});

test("a password that is selected is hidden, also on its own and in part", () => {
  const edge = (which: string) => `${"-".repeat(5)}${which} PRIVATE KEY${"-".repeat(5)}`;
  const file = [
    'const db = { user: "app", password: "correct-horse" };',
    "const key = `" + edge("BEGIN"),
    "aB3+/".repeat(12),
    edge("END") + "`;",
    'const url = "postgres://app:app@db";',
    "const port = 1;",
  ].join("\r\n");
  const at = (text: string, fromLine: number, toLine = fromLine) =>
    shownSelection(file, { path: "src/db.ts", text, fromLine, toLine });
  assert.equal(at("correct-horse", 1), "[redacted]");
  assert.equal(at("horse", 1), "[redacted]");
  assert.equal(at('horse" };\nconst', 1, 2), '[redacted]" };\nconst');
  assert.equal(at("aB3+/aB3+/", 3), "[redacted private key]");
  assert.equal(at("aB3+/".repeat(12) + "\n", 3), "[redacted private key]");
  assert.equal(at('user: "app"', 1), 'user: "app"');
  assert.equal(at("const port = 1;", 6), "const port = 1;");
  // The same word as a name, which its line shows anyway.
  assert.equal(at("app", 5), "app");
  // Not what these lines say, or no file to look in.
  const line = 'password: "correct-horse"';
  assert.equal(at(line, 2), 'password: "[redacted]"');
  const selection = { path: "src/db.ts", text: line, fromLine: 1, toLine: 1 };
  assert.equal(shownSelection(undefined, selection), 'password: "[redacted]"');
});
