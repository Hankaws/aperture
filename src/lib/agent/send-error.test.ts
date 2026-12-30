import assert from "node:assert/strict";
import { test } from "node:test";
import { isNetworkError } from "../ask-server.ts";
import { closedLine, cutOffLine, describeSendError } from "./send-error.ts";

test("a dropped connection, in each browser's words, reads as one plain line", () => {
  for (const message of [
    "Failed to fetch",
    "NetworkError when attempting to fetch resource.",
    "Load failed",
  ]) {
    assert.equal(isNetworkError(new TypeError(message)), true, message);
    assert.equal(
      describeSendError(new TypeError(message), true),
      "Could not reach Aperture. Check your connection, then press Retry.",
    );
    // No Retry button, no promise of one.
    assert.equal(
      describeSendError(new TypeError(message)),
      "Could not reach Aperture. Check your connection.",
    );
  }
});

test("other failures keep their own message", () => {
  assert.equal(isNetworkError(new Error("Failed to fetch")), false);
  assert.equal(isNetworkError(new TypeError("x is not a function")), false);
  assert.equal(describeSendError(new Error("Session cap reached")), "Session cap reached");
  assert.match(describeSendError(new Error("Unauthorized")), /Sign in to run Composer/);
  assert.equal(describeSendError("nope"), "Request failed");
});

test("a reply cut off mid-stream says so, and offers Retry only with the button", () => {
  assert.equal(
    cutOffLine(true),
    "The connection to the model dropped before the reply finished. Press Retry to carry on.",
  );
  assert.equal(
    cutOffLine(),
    "The connection to the model dropped before the reply finished. Try again.",
  );
  const closed = "The page was reloaded or closed before this answer was finished.";
  assert.equal(closedLine(true), `${closed} Press Retry to ask again.`);
  assert.equal(closedLine(), `${closed} Ask again to go on.`);
});
