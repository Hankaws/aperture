import assert from "node:assert/strict";
import test from "node:test";
import { signInProblem } from "./sign-in-problem.ts";

test("a sign-in that cannot start says why, and when to try again", () => {
  assert.match(signInProblem({ status: 429, message: "Too many requests." }), /ten seconds/);
  // The runtime gate's answer has no "message", so nothing would have been shown.
  assert.match(signInProblem({ status: 503, statusText: "" }), /in a few minutes/);
  assert.match(signInProblem(new TypeError("Failed to fetch")), /Check your connection/);
});

test("what the server says about one account is passed on, and nothing is never the answer", () => {
  const wrong = { status: 401, message: "Invalid email or password" };
  assert.equal(signInProblem(wrong), "Invalid email or password");
  assert.equal(signInProblem(new Error("Pop-up blocked")), "Pop-up blocked");
  for (const nothing of [undefined, null, {}, new Error("")])
    assert.match(signInProblem(nothing), /didn't start/);
});
