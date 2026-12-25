import { test } from "node:test";
import assert from "node:assert/strict";
import { isRecord } from "./guards.ts";
import { nameList, plural } from "./plural.ts";

test("plural adds an s unless one, and takes an irregular plural", () => {
  assert.equal(plural(1, "file"), "1 file");
  assert.equal(plural(0, "file"), "0 files");
  assert.equal(plural(2, "entry", "entries"), "2 entries");
});

test("nameList joins names as a sentence does, and counts the ones past its limit", () => {
  assert.equal(nameList([]), "");
  assert.equal(nameList(["a"]), "a");
  assert.equal(nameList(["a", "b"]), "a and b");
  assert.equal(nameList(["a", "b", "c"]), "a, b and c");
  assert.equal(nameList(["a", "b", "c", "d"]), "a, b, c and 1 more");
  assert.equal(nameList(["a", "b", "c"], 2), "a, b and 1 more");
});

test("isRecord accepts objects and rejects null, arrays and primitives", () => {
  assert.equal(isRecord({}), true);
  for (const v of [null, undefined, [], "x", 0, true]) assert.equal(isRecord(v), false);
});
