import assert from "node:assert/strict";
import test from "node:test";
import { canLock } from "./lock.ts";
import { BACKUP_KEY, BACKUP_REPOSITORY, makesCopies } from "./settings.ts";

test("the repository and the key for the copies are set together, and the key can lock", () => {
  assert.equal(makesCopies, BACKUP_REPOSITORY !== "");
  assert.equal(BACKUP_KEY !== "", makesCopies, "one of the two is missing");
  if (!makesCopies) return;
  // GitHub's number for it, not its name: a name can go to somebody else.
  assert.match(BACKUP_REPOSITORY, /^\d+$/);
  assert.equal(canLock(BACKUP_KEY), true);
});
