import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampSession,
  fileKey,
  loadSession,
  moveFileKey,
  replacedStretch,
  saveSession,
} from "./session.ts";

/** Every test in a project of its own, as `opened` in the store counts them. */
let opened = 0;
const newProject = () => ++opened;

test("clampSession keeps the caret inside the doc", () => {
  const next = clampSession({ anchor: 40, head: 80, scrollTop: 12 }, 50);
  assert.equal(next.anchor, 40);
  assert.equal(next.head, 50);
  assert.equal(next.scrollTop, 12);
});

test("save and load round-trip a tab", () => {
  const project = newProject();
  const store = fileKey("src/store.ts", project);
  const session = {
    anchor: 3,
    head: 3,
    scrollTop: 90,
    history: { text: "const a = 1;\n", steps: {} },
  };
  saveSession(store, session);
  assert.equal(fileKey("src/store.ts", project), store);
  assert.deepEqual(loadSession(store), session);
  assert.notEqual(fileKey("src/index.ts", project), store);
  assert.equal(loadSession(fileKey("src/index.ts", project)), undefined);
});

test("a renamed file is still the same one, and a new file at its old name is not", () => {
  const project = newProject();
  const draft = fileKey("draft.txt", project);
  moveFileKey("draft.txt", "final.txt");
  assert.equal(fileKey("final.txt", project), draft);
  assert.notEqual(fileKey("draft.txt", project), draft);
});

test("a file moved to the name of a deleted one does not take over its Ctrl+Z", () => {
  const project = newProject();
  const deleted = fileKey("notes.txt", project);
  // Never opened, so it has no key yet.
  moveFileKey("draft.txt", "notes.txt");
  assert.notEqual(fileKey("notes.txt", project), deleted);
});

test("in another project the same path is another file", () => {
  const project = newProject();
  const readme = fileKey("README.md", project);
  saveSession(readme, { anchor: 5, head: 5, scrollTop: 0 });
  const other = fileKey("README.md", newProject());
  assert.notEqual(other, readme);
  assert.equal(loadSession(other), undefined);
  assert.equal(loadSession(readme), undefined, "nothing of the last project is kept");
});

test("the files left last keep theirs, the oldest go", () => {
  const project = newProject();
  const keys = Array.from({ length: 80 }, (_, i) => fileKey(`src/${i}.ts`, project));
  const session = { anchor: 1, head: 1, scrollTop: 0 };
  for (const key of keys) saveSession(key, session);
  // Looked at again, so it is not the oldest any more.
  saveSession(keys[30]!, session);
  for (const path of [
    "a.ts",
    "b.ts",
    "c.ts",
    "d.ts",
    "e.ts",
    "f.ts",
    "g.ts",
    "h.ts",
    "i.ts",
    "j.ts",
    "k.ts",
  ])
    saveSession(fileKey(path, project), session);
  assert.equal(loadSession(keys[0]!), undefined);
  assert.equal(loadSession(keys[29]!), undefined);
  assert.deepEqual(loadSession(keys[30]!), session);
  assert.deepEqual(loadSession(keys[79]!), session);
});

test("a caret stays at its words when the text above it changes", () => {
  const swap = (was: string, now: string, at: number) => {
    const { change, place } = replacedStretch(was, now);
    assert.equal(was.slice(0, change.from) + change.insert + was.slice(change.to), now);
    return now.slice(0, place(at)) + "|" + now.slice(place(at));
  };
  assert.equal(swap("a\nb\nc", "a\nnew\nb\nc", 3), "a\nnew\nb|\nc");
  assert.equal(swap("a\nb\nc", "a\nb\nc\nd", 1), "a|\nb\nc\nd");
  assert.equal(swap("one\nb\nc", "b\nc", 5), "b|\nc");
  assert.equal(swap("aaa", "aaaa", 3), "aaa|a");
  assert.equal(swap("abc", "", 3), "|");
  assert.equal(swap("", "abc", 0), "|abc");
  assert.equal(swap("a1b2c", "a9b8c", 3), "a9b|8c");
});
