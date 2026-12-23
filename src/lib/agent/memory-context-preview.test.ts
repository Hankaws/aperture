import assert from "node:assert/strict";
import test from "node:test";
import { previewMemoryContext } from "./memory-context-preview.ts";
import { selectMemory } from "./memory-retrieval.ts";
import { CONTEXT_LIMIT, type MemoryNote } from "./project-memory.ts";

function note(text: string, kind: MemoryNote["kind"] = "Solution", enabled = true): MemoryNote {
  return { id: crypto.randomUUID(), text, kind, enabled };
}

test("preview matches the ordered, serialized reference notes and character count", () => {
  const entries = [
    note("Fix timezones"),
    note("Repair database migration"),
    note("Use UTC for timestamps", "Convention"),
    note("Database transaction isolation", "Decision"),
    note("Disabled database note", "Failure", false),
    { ...note("Archived migration note"), enabled: false, archived: true },
  ];
  const actual = selectMemory(entries, "database migration");
  const preview = previewMemoryContext(entries, "database migration");
  assert.deepEqual(
    preview.entries.map(({ id }) => id),
    actual.noteIds,
  );
  assert.deepEqual(
    preview.entries.map(({ category, note }) => ({ category, note })),
    JSON.parse(actual.context),
  );
  assert.equal(preview.characters, actual.context.length);
  assert.deepEqual(preview.excluded, { disabled: 1, archived: 1, budget: 0 });
  assert.equal(preview.entries[0]?.category, "Decision");
});

test("preview reflects a draft change without altering saved notes", () => {
  const a = note("Repair database migration");
  const b = note("Fix timezone offsets");
  const notes = [a, b];
  assert.deepEqual(
    previewMemoryContext(notes, "timezone").entries.map((n) => n.id),
    [b.id, a.id],
  );
  assert.deepEqual(
    previewMemoryContext(notes, "database").entries.map((n) => n.id),
    [a.id, b.id],
  );
  assert.deepEqual(notes, [a, b]);
});

test("preview reports budget exclusions and handles zero and empty memory", () => {
  const mandatory = note("Use UTC", "Convention");
  const long = note("database ".repeat(75));
  const archived = { ...note("Archive"), enabled: false, archived: true };
  const disabled = note("Disabled", "Decision", false);
  const notes = [mandatory, long, archived, disabled];
  const small = previewMemoryContext(notes, "database", 100);
  assert.deepEqual(
    small.entries.map((n) => n.id),
    [mandatory.id],
  );
  assert.deepEqual(small.excluded, { disabled: 1, archived: 1, budget: 1 });
  assert.equal(small.characters, selectMemory(notes, "database", 100).context.length);
  assert.deepEqual(previewMemoryContext(notes, "database", 0), {
    entries: [],
    characters: 0,
    excluded: { disabled: 1, archived: 1, budget: 2 },
  });
  assert.deepEqual(previewMemoryContext([], ""), {
    entries: [],
    characters: 0,
    excluded: { disabled: 0, archived: 0, budget: 0 },
  });
  assert.ok(
    previewMemoryContext(
      Array.from({ length: 24 }, () => note(long.text)),
      "database",
      99999,
    ).characters <= CONTEXT_LIMIT,
  );
});

test("preview shows the same redacted text as the model context rather than raw secrets", () => {
  const suspect = note("password=sample_secret_123");
  const preview = previewMemoryContext([suspect], "");
  const selected = selectMemory([suspect], "");
  assert.equal(preview.entries[0]?.note, JSON.parse(selected.context)[0].note);
  assert.doesNotMatch(JSON.stringify(preview.entries), /sample_secret_123/);
});
