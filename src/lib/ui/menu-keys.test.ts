import assert from "node:assert/strict";
import { test } from "node:test";
import { menuKeyTarget } from "./menu-keys.ts";

test("arrows step through a menu and wrap at its ends", () => {
  assert.equal(menuKeyTarget("ArrowDown", 0, 4), 1);
  assert.equal(menuKeyTarget("ArrowDown", 3, 4), 0);
  assert.equal(menuKeyTarget("ArrowUp", 0, 4), 3);
  assert.equal(menuKeyTarget("ArrowUp", 2, 4), 1);
  // Nothing focused yet (-1): down lands on the first item, up on the last.
  assert.equal(menuKeyTarget("ArrowDown", -1, 4), 0);
  assert.equal(menuKeyTarget("ArrowUp", -1, 4), 3);
});

test("Home and End jump to the ends; other keys and empty menus move nothing", () => {
  assert.equal(menuKeyTarget("Home", 2, 4), 0);
  assert.equal(menuKeyTarget("End", 0, 4), 3);
  assert.equal(menuKeyTarget("Enter", 1, 4), null);
  assert.equal(menuKeyTarget("a", 1, 4), null);
  assert.equal(menuKeyTarget("ArrowDown", 0, 0), null);
});
