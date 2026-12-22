import assert from "node:assert/strict";
import test from "node:test";
import {
  activeContext,
  memoryNoteOrigin,
  memoryNoteStatus,
  memoryNotes,
  setMemoryArchived,
  type MemoryNote,
} from "./project-memory.ts";
import { rankMemory, retrieveMemory } from "./memory-retrieval.ts";
import { prepareMemoryApproval } from "./memory-suggestions.ts";

const legacy: MemoryNote = {
  id: crypto.randomUUID(),
  kind: "Decision",
  text: "Use UTC for database timestamps.",
  enabled: true,
};

test("legacy notes remain valid without invented provenance", () => {
  assert.deepEqual(memoryNotes.parse([legacy]), [legacy]);
  assert.equal(memoryNoteOrigin(legacy), "Origin not recorded");
  const manual = { ...legacy, origin: "manual" } as const;
  assert.equal(memoryNoteOrigin(manual), "Added manually");
  assert.deepEqual(memoryNotes.parse([manual]), [manual]);
  assert.equal(memoryNotes.safeParse([{ ...legacy, origin: "unknown system" }]).success, false);
});

test("archiving preserves the note and provenance; restoring does not enable it", () => {
  const original = { ...legacy, origin: "suggestion" } as const;
  const archived = setMemoryArchived(original, true);
  assert.equal(memoryNoteStatus(archived), "Archived");
  assert.equal(memoryNoteOrigin(archived), "Approved suggestion");
  assert.deepEqual(archived, { ...original, enabled: false, archived: true });
  assert.equal(original.enabled, true);
  assert.deepEqual(memoryNotes.parse([archived]), [archived]);
  const restored = setMemoryArchived(archived, false);
  assert.deepEqual(restored, { ...original, enabled: false, archived: false });
  assert.equal(memoryNoteStatus(restored), "Disabled");
  assert.equal(activeContext([restored]), "");
  assert.equal(memoryNoteStatus({ ...restored, enabled: true }), "Enabled");
  assert.match(activeContext([{ ...restored, enabled: true }]), /Use UTC/);
});

test("archived notes cannot be enabled or included even with inconsistent input", () => {
  const invalid = { ...legacy, archived: true };
  assert.equal(memoryNotes.safeParse([invalid]).success, false);
  assert.equal(activeContext([invalid]), "");
  assert.deepEqual(rankMemory([invalid], "database timestamps"), []);
  assert.equal(retrieveMemory([invalid], "database timestamps"), "");
  const active = { ...legacy, origin: "manual" } as const;
  assert.deepEqual(JSON.parse(activeContext([active])), [
    { category: legacy.kind, note: legacy.text },
  ]);
});

test("archived notes still prevent duplicates and surface in related-note review", () => {
  const archived = setMemoryArchived(legacy, true);
  const current = { revision: 1, notes: [archived] };
  assert.throws(() => prepareMemoryApproval(current, legacy), /already exists/);
  const result = prepareMemoryApproval(current, {
    kind: "Decision",
    text: "Use local for database timestamps.",
  });
  assert.equal(result.status, "review");
  if (result.status === "review") assert.deepEqual(result.review.related, [archived]);
});
