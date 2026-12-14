import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname } from "./path-parts.ts";

test("dirname is the folder part: empty for a bare name or a root file", () => {
  assert.equal(dirname("a/b/c.ts"), "a/b");
  assert.equal(dirname("c.ts"), "");
  assert.equal(dirname("/c.ts"), "");
  assert.equal(dirname("a/"), "a");
});
