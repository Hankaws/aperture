import { test } from "node:test";
import assert from "node:assert/strict";
import { asPersonLeft, fitEdits, type FittedEdit } from "./fit.ts";
import { LESSONS_PATH, lessonsForPrompt, upsertLesson } from "./lessons.ts";
import type { ProposedEdit } from "./types.ts";

const PATH = "notes.txt";

function change(oldText: string, newText: string, more: Partial<ProposedEdit> = {}): ProposedEdit {
  const id = `e${oldText.length}_${newText.length}`;
  return { id, path: PATH, oldText, newText, description: "Raise it", status: "pending", ...more };
}

/** One file's waiting edits, on the file as it is now. */
function fitted(edits: ProposedEdit[], file?: string): FittedEdit {
  const rows = fitEdits(edits, file === undefined ? {} : { [edits[0]!.path]: file });
  assert.equal(rows.length, 1);
  return rows[0]!;
}

test("an edit whose file nobody touched is the edit as it was made", () => {
  const edit = change("one\ntwo\n", "ONE\ntwo\n");
  assert.deepEqual(fitted([edit], "one\ntwo\n"), edit);
  const added = change("", "new\r\n");
  assert.deepEqual(fitted([added]), added);
  const removed = change("one\n", "", { deleted: true });
  assert.deepEqual(fitted([removed], "one\n"), removed);
  assert.deepEqual(fitted([removed]), removed, "gone already");
});

test("an edit goes onto what was typed beside it", () => {
  const edit = change("one\ntwo\nthree\n", "ONE\ntwo\nthree\n");
  assert.deepEqual(fitted([edit], "one\ntwo\nthree, typed\n"), {
    ...edit,
    oldText: "one\ntwo\nthree, typed\n",
    newText: "ONE\ntwo\nthree, typed\n",
    carried: true,
  });
  // Typed by hand before Apply: nothing is left to change.
  const { oldText, newText, clash } = fitted([edit], "ONE\ntwo\nthree\n");
  assert.equal(newText, oldText);
  assert.equal(clash, undefined);
});

test("where both changed the same line, the edit says where and has both versions", () => {
  const edit = change("one\ntwo\nthree\n", "one\nTWO\nTHREE\n");
  const { newText, clash } = fitted([edit], "zero\none\ntwo, typed\nthree\n");
  assert.equal(newText, "zero\none\nTWO\nTHREE\n");
  assert.deepEqual(clash, {
    text: "also changed at line 3 while this change waited",
    line: 3,
    mine: "zero\none\ntwo, typed\nTHREE\n",
  });
  const only = fitted([change("one\ntwo\n", "one\nTWO\n")], "one\ntwo, typed\n");
  assert.equal(only.clash?.mine, null, "the file's line leaves nothing of the edit");
});

test("the places both changed are listed, the first three by line", () => {
  const nine = Array.from({ length: 9 }, (_, i) => `${i + 1}`);
  const at = (places: number[], word: string) =>
    nine.map((line, i) => (places.includes(i + 1) ? `${line} ${word}` : line)).join("\n");
  const said = (...places: number[]) =>
    fitted([change(nine.join("\n"), at(places, "changed"))], at(places, "typed")).clash?.text;
  assert.match(said(2, 3)!, /changed at lines 2–3 while/);
  assert.match(said(1, 3, 5)!, /changed at lines 1, 3, 5 while/);
  assert.match(said(1, 3, 5, 7)!, /changed at lines 1, 3, 5 and 1 more place while/);
  assert.match(said(1, 3, 5, 7, 9)!, /changed at lines 1, 3, 5 and 2 more places while/);
});

test("a removed file, a removal and a rewritten file are one choice", () => {
  const edit = change("one\n", "ONE\n");
  assert.deepEqual(fitted([edit]).clash, {
    text: "was removed while this change waited",
    line: 1,
    mine: null,
  });
  const removal = fitted([change("one\n", "", { deleted: true })], "one\ntyped\n");
  assert.equal(removal.clash?.text, "changed while its removal waited");
  assert.equal(removal.clash?.mine, null);

  const long = (word: string) => Array.from({ length: 3000 }, (_, i) => `${word} ${i}`).join("\n");
  const rewritten = fitted([change(long("line"), long("changed"))], long("typed"));
  assert.match(rewritten.clash!.text, /^changed too much/);
  assert.equal(rewritten.clash?.mine, null);
  assert.equal(rewritten.newText, long("changed"));
});

test("the last edit to a file is the one that counts: it holds those before it", () => {
  const first = change("one\ntwo\nthree\n", "ONE\ntwo\nthree\n");
  // Made on the file as typed in since.
  const follow = change("one\ntwo\ntyped\n", "ONE\nTWO\ntyped\n", { id: "follow" });
  assert.deepEqual(fitted([first, follow], "one\ntwo\ntyped\n"), follow);
  assert.equal(
    fitted([first, follow], "one\ntwo\ntyped, more\n").newText,
    "ONE\nTWO\ntyped, more\n",
  );
});

test("typing in a file that came with \\r\\n does not change its every line", () => {
  const edit = change("one\r\ntwo\r\nthree\r\n", "ONE\r\ntwo\r\nthree\r\n");
  const { newText, clash } = fitted([edit], "one\ntwo\nthree, typed\n");
  assert.equal(newText, "ONE\ntwo\nthree, typed\n");
  assert.equal(clash, undefined);
  assert.deepEqual(fitted([edit], edit.oldText), edit);
  assert.equal(fitted([edit]).newText, edit.newText, "removed: it comes back as the edit has it");
});

test("lessons are written by the app, so both sides' lines stay and nothing is asked", () => {
  const empty = upsertLesson("", "m", "up", "Short like this.");
  const mine = upsertLesson(empty, "a", "down", "No tests were run.");
  const theirs = upsertLesson(empty, "b", "down", "Read the file first.");
  const { newText, clash } = fitted([change(empty, theirs, { path: LESSONS_PATH })], mine);
  assert.equal(clash, undefined);
  const said = lessonsForPrompt(newText);
  for (const words of ["Short like this", "No tests were run", "Read the file first"])
    assert.ok(said.includes(words), words);
  assert.equal(
    fitted([change(empty, theirs, { path: LESSONS_PATH })]).clash,
    undefined,
    "file gone",
  );
});

test("the same texts are the same edit, for the editor to tell that nothing changed", () => {
  const edits = [change("one\n", "ONE\n"), change("a\n", "b\n", { path: "b.txt" })];
  const files = { [PATH]: "one\ntyped\n", "b.txt": "a\n" };
  const before = fitEdits(edits, files);
  const typed = fitEdits(edits, { ...files, "b.txt": "a\ntyped\n" });
  assert.equal(typed[0], before[0]);
  assert.notEqual(typed[1], before[1]);
  const noted = { ...edits[0]!, notes: [] };
  assert.notEqual(fitEdits([noted], files)[0], before[0]);
});

test("a file may be named like something every object has", () => {
  const edit = change("", "new\n", { path: "constructor" });
  assert.deepEqual(fitted([edit]), edit);
});

test("the agent is sent the person's lines where both changed the same", () => {
  const waiting = fitEdits(
    [
      change("one\ntwo\n", "ONE\ntwo\n", { path: "beside.txt" }),
      change("one\ntwo\n", "ONE\nTWO\n", { path: "same.txt" }),
      change("one\n", "ONE\n", { path: "all.txt" }),
    ],
    { "beside.txt": "one\ntyped\n", "same.txt": "one\ntyped\n", "all.txt": "typed\n" },
  );
  const sent = asPersonLeft(waiting);
  assert.deepEqual(
    sent.map((edit) => [edit.path, edit.oldText, edit.newText]),
    [
      ["beside.txt", "one\ntyped\n", "ONE\ntyped\n"],
      ["same.txt", "one\ntyped\n", "ONE\ntyped\n"],
    ],
  );
  for (const edit of sent) assert.equal("clash" in edit || "carried" in edit, false);
});
