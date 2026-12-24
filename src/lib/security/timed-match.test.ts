import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { matchEach, stretch, timeLeft } from "./timed-match.ts";

/** Tries every way to split the letters up: the time doubles with each of them. */
const SLOW = /^(?:a+)+$/;
const HARD = `${"a".repeat(60)}!`;

test("matchEach says for each text whether the pattern matches it", () => {
  const time = stretch(5_000);
  assert.deepEqual(matchEach(/b/i, ["abc", "xyz", "B"], time), [true, false, true]);
  assert.deepEqual(matchEach(/b/, [], time), []);
  assert.deepEqual(matchEach(SLOW, ["aaa", "aab"], time), [true, false]);
  assert.ok(timeLeft(time) > 0);
});

test("a pattern is stopped when the time is over, and nothing after it starts", () => {
  const time = stretch(100);
  assert.equal(
    quickly(() => matchEach(SLOW, ["aaa", HARD], time)),
    null,
  );
  assert.ok(timeLeft(time) <= 0);
  assert.equal(matchEach(/b/, ["abc"], time), null);
  // The next stretch starts afresh, with nothing left over from the one before.
  assert.deepEqual(matchEach(/b/, ["abc"], stretch(5_000)), [true]);
});

test("where nothing can stop a pattern, the time is looked at between two texts", async () => {
  const process = globalThis.process;
  const builtin = process.getBuiltinModule;
  Object.assign(process, { getBuiltinModule: undefined });
  try {
    const fresh = "./timed-match.ts?browser";
    const browser = (await import(fresh)) as typeof import("./timed-match.ts");
    assert.deepEqual(browser.matchEach(/b/, ["abc", "xyz"], browser.stretch(5_000)), [true, false]);
    assert.equal(browser.matchEach(/b/, ["abc"], browser.stretch(0)), null);
  } finally {
    Object.assign(process, { getBuiltinModule: builtin });
  }
});
