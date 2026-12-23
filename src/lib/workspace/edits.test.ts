import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attachNotesToPending,
  ownEditIds,
  settledBy,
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
  const undo = (applied: ProposedEdit, ...waiting: ProposedEdit[]) =>
    waitAgain(chat({ ...applied, status: "applied" }, ...waiting), chat(applied, ...waiting));
  assert.deepEqual(
    undo(first, later, elsewhere, copy),
    chat(first, { ...later, oldText: "one\ntwo, typed\nthree" }, elsewhere, copy),
  );
  // Typed over since: what is the first's is no longer to be told.
  const over = { ...later, oldText: "ONE, typed\ntwo\nthree" };
  assert.deepEqual(undo(first, over), chat(first, over));
  // Waiting all along: it was not made on the first, though it is in the same file.
  assert.deepEqual(waitAgain(chat(first, later), chat(first, later)), chat(first, later));
});

test("withoutUnchanged drops what came back as it was sent, and keeps a revised one", () => {
  assert.deepEqual(withoutUnchanged([pending], [pending]), []);
  const revised = { ...pending, newText: "c" };
  assert.deepEqual(withoutUnchanged([revised], [pending]), [revised]);
  assert.deepEqual(withoutUnchanged([pending], []), [pending]);
});
