import assert from "node:assert/strict";
import { test } from "node:test";
import { errorText } from "./error-text.ts";

test("a sentence stays as it is; nothing usable gives the fallback", () => {
  assert.equal(
    errorText(new Error("Add a model key in Settings."), "x"),
    "Add a model key in Settings.",
  );
  assert.equal(errorText("nope", "Could not send."), "Could not send.");
  assert.equal(errorText(new Error("  "), "Could not send."), "Could not send.");
});

test("an input check's JSON list of issues becomes one plain line naming the field", () => {
  const zod = JSON.stringify([
    { origin: "string", code: "invalid_format", path: ["botId"], message: "Invalid string" },
  ]);
  assert.equal(
    errorText(new Error(zod), "x"),
    "The server turned that request down (botId). Reload the page and try again.",
  );
  const noPath = JSON.stringify([{ code: "custom", path: [], message: "Bad" }]);
  assert.equal(
    errorText(new Error(noPath), "x"),
    "The server turned that request down. Reload the page and try again.",
  );
});

test("text that only looks like JSON is kept", () => {
  assert.equal(errorText(new Error("[1, 2]"), "x"), "[1, 2]");
  assert.equal(errorText(new Error("[not json"), "x"), "[not json");
});
