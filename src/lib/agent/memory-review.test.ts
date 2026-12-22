import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_MEMORY_VIEW,
  isDefaultMemoryView,
  memoryEditChanged,
  reviewMemory,
  type MemoryView,
} from "./memory-review.ts";
import type { MemoryNote, ProjectMemoryOverview } from "./project-memory.ts";

const notes: MemoryNote[] = [
  { id: "a", kind: "Decision", text: "Use Café UTC dates.", enabled: true },
  { id: "b", kind: "Convention", text: "Use UTC timestamps.", enabled: false, archived: true },
  { id: "c", kind: "Failure", text: "Database migration failed.", enabled: false },
  { id: "d", kind: "Solution", text: "Repair database migration.", enabled: true },
  { id: "e", kind: "Decision", text: "Prefer UTC for dates.", enabled: true },
];
const usage: ProjectMemoryOverview["usage"] = {
  a: { retrievals: 3, lastRetrievedAt: 10 },
  b: { retrievals: 10, lastRetrievedAt: 20 },
  d: { retrievals: 3, lastRetrievedAt: 30 },
};
const results = (view: Partial<MemoryView> = {}) =>
  reviewMemory(notes, usage, { ...DEFAULT_MEMORY_VIEW, ...view }).map((note) => note.id);

test("default saved order keeps archived notes last", () => {
  assert.deepEqual(results(), ["a", "c", "d", "e", "b"]);
  assert.equal(isDefaultMemoryView({ ...DEFAULT_MEMORY_VIEW }), true);
  assert.equal(isDefaultMemoryView({ ...DEFAULT_MEMORY_VIEW, order: "most" }), false);
});

test("search is Unicode-normalized, case-insensitive and matches every term", () => {
  assert.deepEqual(results({ search: "  DATES   CAFE\u0301 " }), ["a"]);
  assert.deepEqual(results({ search: "migration database" }), ["c", "d"]);
  assert.deepEqual(results({ search: "unmatched" }), []);
  assert.deepEqual(results({ search: " " }), results());
});

test("category, lifecycle status, usage and search intersect without conflating archive and disable", () => {
  assert.deepEqual(results({ status: "Disabled" }), ["c"]);
  assert.deepEqual(results({ status: "Archived" }), ["b"]);
  assert.deepEqual(results({ status: "Enabled", category: "Decision", search: "utc" }), ["a", "e"]);
  assert.deepEqual(
    results({ status: "Enabled", category: "Decision", search: "utc", usage: "recorded" }),
    ["a"],
  );
  assert.deepEqual(
    results({ status: "Enabled", category: "Decision", search: "utc", usage: "unrecorded" }),
    ["e"],
  );
  assert.deepEqual(results({ usage: "unrecorded" }), ["c", "e"]);
});

test("usage sort is deterministic, puts unrecorded entries at zero and retains ties", () => {
  assert.deepEqual(results({ order: "most" }), ["b", "a", "d", "c", "e"]);
  assert.deepEqual(results({ order: "fewest" }), ["c", "e", "a", "d", "b"]);
  assert.deepEqual(results({ order: "recent" }), ["d", "b", "a", "c", "e"]);
  assert.deepEqual(results({ order: "most", status: "Enabled" }), ["a", "d", "e"]);
});

test("reviewing notes does not alter saved notes, statistics, or default filters", () => {
  const before = structuredClone({ notes, usage, defaults: DEFAULT_MEMORY_VIEW });
  reviewMemory(Object.freeze([...notes]), usage, {
    ...DEFAULT_MEMORY_VIEW,
    order: "recent",
    status: "Enabled",
  });
  assert.deepEqual({ notes, usage, defaults: DEFAULT_MEMORY_VIEW }, before);
  assert.deepEqual(reviewMemory([], {}, { ...DEFAULT_MEMORY_VIEW }), []);
});

test("edit guard detects a remotely changed note after reload but ignores equivalent archive metadata", () => {
  const original = notes[0]!;
  assert.equal(
    memoryEditChanged(original, { ...original, archived: false, origin: "manual" }),
    false,
  );
  for (const latest of [
    { ...original, id: "another" },
    { ...original, text: "Remote edit" },
    { ...original, enabled: false },
    { ...original, kind: "Solution" as const },
    { ...original, archived: true, enabled: false },
  ]) {
    assert.equal(memoryEditChanged(original, latest), true);
  }
});
