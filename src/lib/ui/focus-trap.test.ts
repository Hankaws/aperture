import assert from "node:assert/strict";
import { test } from "node:test";
import { trapTarget } from "./focus-trap.ts";

test("Tab past the last control wraps to the first, Shift+Tab before the first to the last", () => {
  assert.equal(trapTarget(3, 2, false), 0);
  assert.equal(trapTarget(3, 0, true), 2);
});

test("in between, Tab goes to the next control and Shift+Tab to the one before", () => {
  assert.equal(trapTarget(3, 0, false), 1);
  assert.equal(trapTarget(3, 1, false), 2);
  assert.equal(trapTarget(3, 2, true), 1);
});

test("from outside the dialog, Tab comes back in at the start and Shift+Tab at the end", () => {
  assert.equal(trapTarget(3, -1, false), 0);
  assert.equal(trapTarget(3, -1, true), 2);
});

test("one control keeps focus on itself, and a dialog with none takes focus itself", () => {
  assert.equal(trapTarget(1, 0, false), 0);
  assert.equal(trapTarget(1, 0, true), 0);
  assert.equal(trapTarget(0, -1, false), -1);
});
