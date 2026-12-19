import assert from "node:assert/strict";
import test from "node:test";
import { debugInstruction } from "./debug-brief.ts";

test("a debug turn names the cause before the person's words", () => {
  const text = debugInstruction("The total is wrong on the receipt.");
  assert.match(text, /^Work as a debugger\./);
  assert.match(text, /path:line before any edit/);
  assert.match(text, /The total is wrong on the receipt\.$/);
  assert.equal(
    debugInstruction("   "),
    "Work as a debugger. Start from the failure: the red check, the error, or the step that shows it. Name the cause as path:line before any edit. Then propose the smallest change that fixes that cause, and the one test that would have caught it. Do not refactor code the bug does not touch. Do not call it fixed until a check says so.",
  );
});
