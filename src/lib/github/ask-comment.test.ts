import assert from "node:assert/strict";
import { test } from "node:test";
import { botAskComment, isShortAsk } from "./ask-comment.ts";

test("a new issue is asked with /aperture alone, and a short command is the comment", () => {
  assert.equal(botAskComment("Fix the cart total", false), "/aperture");
  assert.equal(botAskComment("Fix the cart total", true), "/aperture Fix the cart total");
  assert.equal(botAskComment("look", false), "/aperture look");
  assert.equal(botAskComment("Look", true), "/aperture Look");
  assert.equal(isShortAsk("review"), true);
  assert.equal(isShortAsk("look at the login"), false);
});
