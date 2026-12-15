import assert from "node:assert/strict";
import { test } from "node:test";
import { publishComposerChoice, readComposerChoice, readPlanFirst } from "./plan-first.ts";

test("plan first is the default, and 0 means edit straight away", () => {
  assert.equal(readPlanFirst(() => null), true);
  assert.equal(readPlanFirst(() => "1"), true);
  assert.equal(readPlanFirst(() => "0"), false);
  assert.equal(
    readPlanFirst(() => {
      throw new Error("blocked");
    }),
    true,
  );
});

test("the status choice follows Ask once it is published, and is not Ask before that", () => {
  assert.notEqual(readComposerChoice(), "ask");
  publishComposerChoice("ask");
  assert.equal(readComposerChoice(), "ask");
  publishComposerChoice("edit");
  assert.equal(readComposerChoice(), "edit");
});
