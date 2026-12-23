import assert from "node:assert/strict";
import test from "node:test";
import { reviewMemory } from "./memory-review.ts";
import type { MemoryNote } from "./project-memory.ts";

const note = (id: string, text: string, enabled = true): MemoryNote => ({
  id,
  text,
  enabled,
  kind: "Convention",
});
test("flags normalized duplicates without changing notes", () => {
  const notes = [note("a", "Use UTC"), note("b", " use  utc ")];
  assert.deepEqual(reviewMemory(notes), [{ first: "a", second: "b", kind: "duplicate" }]);
  assert.equal(notes[1]?.text, " use  utc ");
});
test("flags explicit opposing conventions only", () => {
  assert.deepEqual(
    reviewMemory([note("a", "Use UTC."), note("b", "Never use UTC"), note("c", "Use ISO dates")]),
    [{ first: "a", second: "b", kind: "possible-conflict" }],
  );
});
test("ignores disabled notes", () => {
  assert.deepEqual(reviewMemory([note("a", "Use UTC"), note("b", "Use UTC", false)]), []);
});
