import assert from "node:assert/strict";
import test from "node:test";
import { LESSONS_PATH, upsertLesson } from "./lessons.ts";
import {
  sameWrite,
  stagedAgain,
  takeBack,
  wayInWords,
  withoutWrites,
  withWrite,
  type Step,
} from "./take-back.ts";

/** A change of one file, a.txt. */
const change = (was: string | null, left: string | null): Step => ({
  before: { "a.txt": was },
  left: { "a.txt": left },
});
/** What undoing it makes of the file, and what it says is in the way. */
function undo(step: Step, now: string | undefined) {
  const { files, newer, inTheWay } = takeBack(now === undefined ? {} : { "a.txt": now }, step);
  return { text: files["a.txt"], newer, inTheWay };
}

test("files nobody touched since are as they were, new ones gone and removed ones back", () => {
  const step: Step = {
    before: { "a.txt": "one\r\n", "new.txt": null, "gone.txt": "gone\n" },
    left: { "a.txt": "ONE\r\n", "new.txt": "new\n", "gone.txt": null },
  };
  const files = { "a.txt": "ONE\r\n", "new.txt": "new\n", "other.txt": "typed\n" };
  assert.deepEqual(takeBack(files, step), {
    files: { "a.txt": "one\r\n", "gone.txt": "gone\n", "other.txt": "typed\n" },
    newer: [],
    inTheWay: [],
  });
  assert.equal(files["a.txt"], "ONE\r\n", "the files passed in are not changed");
});

test("what was changed since stays, above, below and right beside the change", () => {
  const step = change("one\ntwo\nthree\nfour\n", "one\nTWO\nthree\nfour\n");
  assert.deepEqual(undo(step, "one\nTWO\nthree\nfour, typed\nfive\n"), {
    text: "one\ntwo\nthree\nfour, typed\nfive\n",
    newer: ["a.txt"],
    inTheWay: [],
  });
  assert.equal(undo(step, "zero\none\nTWO\nthree\nfour\n").text, "zero\none\ntwo\nthree\nfour\n");
  assert.equal(undo(step, "one\nTWO\nthree, typed\nfour\n").text, "one\ntwo\nthree, typed\nfour\n");
});

test("a line changed again is named, and only that is lost when it is undone anyway", () => {
  const step = change("one\ntwo\nthree\nfour\n", "one\nTWO\nthree\nfour\n");
  assert.deepEqual(undo(step, "one\nTWO, typed\nthree\nfour, typed\n"), {
    text: "one\ntwo\nthree\nfour, typed\n",
    newer: [],
    inTheWay: ["a.txt was changed again at line 2, and that would be lost"],
  });
  // Two places, one of them after a line that was typed above.
  const two = change("one\ntwo\nthree\nfour\n", "ONE\ntwo\nthree\nFOUR\n");
  assert.deepEqual(undo(two, "ONE!\ntwo\nsome\nmore\nthree\nFOUR!\n").inTheWay, [
    "a.txt was changed again at lines 1, 6, and that would be lost",
  ]);
});

test("a change someone already took back, by hand or by Undo, is not taken back twice", () => {
  const step = change("one\ntwo\nthree\n", "one\nTWO\nTHREE\n");
  // Back to the old text, all of it or line by line.
  assert.deepEqual(undo(step, "one\ntwo\nthree\n"), {
    text: "one\ntwo\nthree\n",
    newer: [],
    inTheWay: [],
  });
  assert.equal(undo(step, "one\ntwo\nTHREE\n").text, "one\ntwo\nthree\n");
  assert.deepEqual(undo(change(null, "new\n"), undefined).inTheWay, []);
  assert.deepEqual(undo(change("gone\n", null), "gone\n"), {
    text: "gone\n",
    newer: [],
    inTheWay: [],
  });
});

test("a file made, removed or made again since is not removed or replaced unasked", () => {
  assert.deepEqual(undo(change(null, "new\n"), "new\ntyped\n"), {
    text: undefined,
    newer: [],
    inTheWay: ["a.txt was changed since, and would be deleted"],
  });
  assert.deepEqual(undo(change("one\n", "ONE\n"), undefined), {
    text: "one\n",
    newer: [],
    inTheWay: ["a.txt was removed since, and would come back"],
  });
  assert.deepEqual(undo(change("one\n", null), "another\n"), {
    text: "one\n",
    newer: [],
    inTheWay: ["a.txt was made again since, and would be replaced"],
  });
});

test("a file the change was allowed to write but left alone keeps what is there", () => {
  assert.equal(undo(change("one\n", "one\n"), "typed\n").text, "typed\n");
  assert.equal(undo(change("one\n", "one\n"), undefined).text, undefined);
  assert.equal(undo(change(null, null), "made since\n").text, "made since\n");
});

test("a checkpoint saved before it kept what the change left goes back to its text", () => {
  assert.deepEqual(undo({ before: { "a.txt": "one\n" } }, "ONE, typed\n"), {
    text: "one\n",
    newer: [],
    inTheWay: [],
  });
  assert.equal(undo({ before: { "a.txt": null }, left: {} }, "new\n").text, undefined);
});

test("a file with Windows line ends, which typing changes on every line, still tells what is newer", () => {
  const step = change("one\r\ntwo\r\nthree\r\n", "one\r\nTWO\r\nthree\r\n");
  assert.deepEqual(undo(step, "one\nTWO\nthree, typed\n"), {
    text: "one\ntwo\nthree, typed\n",
    newer: ["a.txt"],
    inTheWay: [],
  });
  assert.deepEqual(undo(step, "one\nTWO\nthree\n"), {
    text: "one\ntwo\nthree\n",
    newer: [],
    inTheWay: [],
  });
});

test("a long file changed all over since is not merged line by line", () => {
  const lines = (word: string) =>
    `${Array.from({ length: 2500 }, (_, i) => word + i).join("\n")}\n`;
  const step = change(lines("a"), `${lines("a")}last\n`);
  assert.deepEqual(undo(step, lines("b")), {
    text: lines("a"),
    newer: [],
    inTheWay: ["a.txt was changed too much since, and that would be lost"],
  });
});

test("a renamed file goes back to its old name with what was typed in it since", () => {
  const step: Step = {
    before: { "old.txt": "one\ntwo\n", "new.txt": null, "uses.txt": "old.txt\nlast\n" },
    left: { "old.txt": null, "new.txt": "one\ntwo\n", "uses.txt": "new.txt\nlast\n" },
    moved: [["old.txt", "new.txt"]],
  };
  const renamed = { "new.txt": "one\ntwo\n", "uses.txt": "new.txt\nlast\n" };
  assert.deepEqual(takeBack(renamed, step), {
    files: { "old.txt": "one\ntwo\n", "uses.txt": "old.txt\nlast\n" },
    newer: [],
    inTheWay: [],
  });
  assert.deepEqual(takeBack({ ...renamed, "new.txt": "one\ntwo, typed\n" }, step), {
    files: { "old.txt": "one\ntwo, typed\n", "uses.txt": "old.txt\nlast\n" },
    newer: ["old.txt"],
    inTheWay: [],
  });
  // Another file has the old name by now, or the renamed one is gone.
  assert.deepEqual(takeBack({ ...renamed, "old.txt": "another\n" }, step), {
    files: { "old.txt": "one\ntwo\n", "uses.txt": "old.txt\nlast\n" },
    newer: [],
    inTheWay: ["old.txt was made again since, and would be replaced"],
  });
  assert.deepEqual(takeBack({ "uses.txt": "new.txt\nlast\n" }, step).inTheWay, [
    "new.txt was removed since, and would come back",
  ]);
  // Already back under the old name.
  const back = { "old.txt": "one\ntwo, typed\n", "uses.txt": "old.txt\nlast\n" };
  assert.deepEqual(takeBack(back, step), { files: back, newer: [], inTheWay: [] });
});

test("lessons the app wrote since stay, and are never in the way", () => {
  const first = upsertLesson("", "run", "down", "Run the tests first.");
  const more = upsertLesson(first, "later", "up", "Keep it short.");
  const step: Step = { before: { [LESSONS_PATH]: null }, left: { [LESSONS_PATH]: first } };
  const taken = takeBack({ [LESSONS_PATH]: more }, step);
  assert.deepEqual([taken.newer, taken.inTheWay], [[], []]);
  assert.match(taken.files[LESSONS_PATH]!, /- Keep it short\./);
  assert.doesNotMatch(taken.files[LESSONS_PATH]!, /Run the tests/);
  // The same line written differently since, and the file gone with its last lesson.
  const said = upsertLesson("", "run", "down", "Run them all.");
  assert.deepEqual(takeBack({ [LESSONS_PATH]: said }, step).files, { [LESSONS_PATH]: said });
  assert.deepEqual(takeBack({ [LESSONS_PATH]: first }, step).files, {});
  assert.deepEqual(takeBack({}, step), { files: {}, newer: [], inTheWay: [] });
});

test("a file may be named like something every object has", () => {
  const step: Step = { before: { constructor: null }, left: { constructor: "new\n" } } as never;
  assert.equal(
    Object.hasOwn(takeBack({ constructor: "new\n" } as never, step).files, "constructor"),
    false,
  );
  assert.deepEqual(takeBack({}, step).inTheWay, []);
});

test("what is in the way reads as one sentence, the first few files of it", () => {
  assert.equal(wayInWords([]), "");
  assert.equal(wayInWords(["a was removed"]), "a was removed.");
  assert.equal(wayInWords(["a", "b", "c"]), "a; b; c.");
  assert.equal(wayInWords(["a", "b", "c", "d", "e"]), "a; b; c; and 2 more.");
});

test("a step that writes again keeps the first text, and what was typed in between is not its own", () => {
  const nothing: Step = { before: {} };
  const start = { "a.css": "top\ncolor: red\nend\n" };
  const first = { "a.css": "top\ncolor: blue\nend\n" };
  const step = withWrite(nothing, ["a.css", "b.css"], start, first);
  assert.deepEqual(step, {
    before: { "a.css": "top\ncolor: red\nend\n", "b.css": null },
    left: { "a.css": "top\ncolor: blue\nend\n", "b.css": null },
  });
  const typed = { "a.css": "top, typed\ncolor: blue\nend\n" };
  const second = { "a.css": "top, typed\ncolor: pink\nend\n", "b.css": "b\n" };
  const both = withWrite(step, ["a.css", "b.css"], typed, second);
  assert.deepEqual(both.left, { "a.css": "top\ncolor: pink\nend\n", "b.css": "b\n" });
  assert.deepEqual(takeBack(second, both), {
    files: { "a.css": "top, typed\ncolor: red\nend\n" },
    newer: ["a.css"],
    inTheWay: [],
  });
  // Written over a line that was typed: the line is the step's now, and goes back with it.
  const over = withWrite(both, ["a.css"], { "a.css": "top\ncolor: typed\nend\n" }, start);
  assert.equal(over.left!["a.css"], "top\ncolor: red\nend\n");
  // Windows line ends the first time, typed in since.
  const windows = withWrite(nothing, ["w"], { w: "a\r\nb\r\n" }, { w: "a\r\nB\r\n" });
  const again = withWrite(windows, ["w"], { w: "a, typed\nB\n" }, { w: "a, typed\nBB\n" });
  assert.equal(takeBack({ w: "a, typed\nBB\n" }, again).files["w"], "a, typed\nb\n");
  // A file it removed and made again, and one whose first write is not known.
  const removed = withWrite(step, ["a.css"], first, {});
  assert.equal(removed.left!["a.css"], null);
  assert.equal(withWrite(removed, ["a.css"], {}, start).left!["a.css"], start["a.css"]);
  assert.deepEqual(withWrite({ before: { a: "x" } }, ["a"], { a: "y" }, { a: "z" }), {
    before: { a: "x" },
    left: {},
  });
});

test("a write taken back once is gone from every step that has it", () => {
  const at = (createdAt: number, step: Step) => ({ createdAt, ...step });
  const both = at(1, { before: { a: "1", b: "1" }, left: { a: "2", b: "2" } });
  const one = at(1, { before: { a: "1" }, left: { a: "2" } });
  const later = at(2, { before: { a: "2" }, left: { a: "3" } });
  const other = at(1, { before: { a: "1" }, left: { a: "3" } });
  assert.equal(sameWrite(both, one, "a"), true);
  assert.equal(sameWrite(both, one, "b"), false);
  assert.equal(sameWrite(one, later, "a"), false);
  assert.equal(sameWrite(one, other, "a"), false);
  assert.equal(sameWrite(one, { before: { a: "1" } }, "a"), false);
  assert.deepEqual(withoutWrites([both, one, later], one), [
    at(1, { before: { b: "1" }, left: { b: "2" } }),
    later,
  ]);
  assert.deepEqual(withoutWrites([{ ...both, paths: ["a", "b"] }], one)[0]!.paths, ["b"]);
  const elsewhere = at(2, { before: { c: "1" }, left: { c: "2" } });
  assert.equal(withoutWrites([elsewhere], one)[0], elsewhere, "not even a copy of it");
});

test("a later change to the same file is told without one that was taken back under it", () => {
  const step = (createdAt: number, was: string, left: string) => ({
    ...{ createdAt, before: { a: was }, left: { a: left } },
  });
  const told = (other: ReturnType<typeof step>, undone: typeof other) =>
    withoutWrites([other], undone)[0]!;
  const first = step(1, "one\ntwo\nthree\n", "ONE\ntwo\nthree\n");
  const second = step(2, "ONE\ntwo\nthree\n", "ONE\ntwo\nTHREE\n");
  assert.deepEqual(told(second, first), step(2, "one\ntwo\nthree\n", "one\ntwo\nTHREE\n"));
  // The first is out of the file, and nothing newer is left there: undoing the second says so.
  assert.deepEqual(takeBack({ a: "one\ntwo\nTHREE\n" }, told(second, first)), {
    files: { a: "one\ntwo\nthree\n" },
    newer: [],
    inTheWay: [],
  });
  // The second had taken out what the first put in: undoing both does not bring it back.
  const added = step(1, "one\n", "one\nadded\n");
  const removed = step(2, "one\nadded\n", "one\n");
  assert.deepEqual(told(removed, added), step(2, "one\n", "one\n"));
  // The first was made on nothing of the second, though its old text looks the same.
  assert.deepEqual(told(added, removed), added);
  // Both changed the same line: as it was.
  const over = step(2, "ONE\ntwo\nthree\n", "ONE!\ntwo\nthree\n");
  assert.deepEqual(told(over, first), over);
  // Saved before `left` was: there is nothing to tell it by.
  const old = { createdAt: 2, before: { a: "x\n" } };
  assert.deepEqual(withoutWrites([old], first), [old]);
  assert.deepEqual(withoutWrites([second], { ...old, createdAt: 1 }), [second]);
});

test("an edit from the saved copy waits again with the texts its step has", () => {
  const step: Step = { before: { a: "old", b: null }, left: { a: "new", b: "made" } };
  const kept = { id: "1", path: "a", oldText: "x", newText: "y", status: "applied" };
  assert.deepEqual(stagedAgain(kept, step), { ...kept, status: "pending" });
  const trimmed = (path: string) => ({
    ...{ id: "2", path, oldText: "", newText: "", status: "applied" },
    ...{ trimmed: true, stats: { added: 1, removed: 1 } },
  });
  const again = { trimmed: undefined, stats: undefined, status: "pending" };
  assert.deepEqual(stagedAgain(trimmed("a"), step), {
    ...{ id: "2", path: "a", oldText: "old", newText: "new" },
    ...again,
  });
  assert.equal(stagedAgain(trimmed("b"), step).oldText, "");
  // No texts to give it: it cannot wait, and stays as it is.
  assert.deepEqual(stagedAgain(trimmed("a"), { before: { a: "old" } }), trimmed("a"));
  assert.deepEqual(stagedAgain(trimmed("c"), step), trimmed("c"));
});
