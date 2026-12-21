import assert from "node:assert/strict";
import test from "node:test";
import { rankMemory, retrieveMemory } from "./memory-retrieval.ts";
import { CONTEXT_LIMIT, type MemoryNote } from "./project-memory.ts";

function note(text: string, kind: MemoryNote["kind"] = "Solution", enabled = true): MemoryNote {
  return { id: crypto.randomUUID(), text, kind, enabled };
}

test("ranks relevant enabled notes without mutating input", () => {
  const unrelated = note("Fix timezone");
  const relevant = note("Repair database migration");
  const disabled = note("database migration repair", "Solution", false);
  const notes = [unrelated, relevant, disabled];
  assert.deepEqual(rankMemory(notes, "Database migration"), [relevant, unrelated]);
  assert.deepEqual(notes, [unrelated, relevant, disabled]);
});

test("preserves conventions within a constrained budget", () => {
  const convention = note("Use UTC", "Convention");
  const solution = note("database ".repeat(60));
  const result = retrieveMemory([solution, convention], "database", 100);
  assert.match(result, /Use UTC/);
  assert.doesNotMatch(result, /database/);
});

test("enforces hard context cap and excludes disabled notes", () => {
  const notes = Array.from({ length: 24 }, () => note("database ".repeat(80)));
  notes.push(note("disabled marker", "Decision", false));
  const result = retrieveMemory(notes, "database", 10000);
  assert.ok(result.length <= CONTEXT_LIMIT);
  assert.doesNotMatch(result, /disabled marker/);
  assert.equal(retrieveMemory(notes, "database", 0), "");
  assert.equal(retrieveMemory(notes, "database", NaN), "");
});
