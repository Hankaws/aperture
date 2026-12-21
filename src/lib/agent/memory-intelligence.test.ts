import assert from "node:assert/strict";
import test from "node:test";
import { assessMemory } from "./memory-intelligence.ts";
import type { MemoryNote } from "./project-memory.ts";

const existing: MemoryNote = {
  id: "note-1",
  kind: "Decision",
  text: "Use UTC for database timestamps",
  enabled: true,
};

test("normalizes case and whitespace for duplicate detection", () => {
  assert.deepEqual(
    assessMemory({ kind: "Decision", text: "  USE UTC  for database timestamps " }, [existing]),
    { status: "duplicate", relatedIds: ["note-1"] },
  );
});

test("flags related decisions for review rather than declaring conflicts", () => {
  assert.deepEqual(
    assessMemory({ kind: "Decision", text: "Use local for database timestamps" }, [existing]),
    { status: "review", relatedIds: ["note-1"] },
  );
});

test("keeps unrelated notes and distinct categories separate", () => {
  assert.equal(
    assessMemory({ kind: "Decision", text: "Prefer compact navigation" }, [existing]).status,
    "new",
  );
  assert.equal(
    assessMemory({ kind: "Convention", text: existing.text }, [existing]).status,
    "new",
  );
});

test("includes disabled notes in duplicate review without mutating them", () => {
  const disabled = Object.freeze({ ...existing, enabled: false });
  const notes = Object.freeze([disabled]);
  assert.equal(assessMemory(existing, notes).status, "duplicate");
  assert.equal(disabled.enabled, false);
});

test("handles empty note collections", () => {
  assert.deepEqual(assessMemory(existing, []), { status: "new", relatedIds: [] });
});
