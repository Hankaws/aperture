import assert from "node:assert/strict";
import test from "node:test";
import {
  exportMemoryBackup,
  MEMORY_BACKUP_MAX_BYTES,
  parseMemoryBackup,
  planMemoryImport,
} from "./memory-backup.ts";
import {
  MAX_NOTES,
  NOTE_LENGTH,
  type MemoryNote,
  type ProjectMemoryOverview,
} from "./project-memory.ts";

function note(text: string, extras: Partial<MemoryNote> = {}): MemoryNote {
  return { id: crypto.randomUUID(), kind: "Decision", text, enabled: true, ...extras };
}
function backup(notes: MemoryNote[], revision = 3) {
  return parseMemoryBackup(exportMemoryBackup({ revision, notes }));
}

test("portable backup round-trips saved order, identity and lifecycle without owner or analytics", () => {
  const first = note("Use UTC", { origin: "manual" });
  const archived = note("Old convention", { archived: true, enabled: false, origin: "suggestion" });
  const disabled = note("New solution", { kind: "Solution", enabled: false });
  const data: ProjectMemoryOverview & { projectId: string; userId: string; permissions: object } = {
    revision: 7,
    notes: [first, archived, disabled],
    usage: { [first.id]: { retrievals: 7, lastRetrievedAt: 100 } },
    projectId: "prj_private",
    userId: "owner_private",
    permissions: { allowed: true },
  };
  const json = exportMemoryBackup(data);
  assert.deepEqual(parseMemoryBackup(json), {
    format: "aperture.project-memory",
    version: 1,
    sourceRevision: 7,
    notes: data.notes,
  });
  assert.doesNotMatch(json, /usage|retrievals|prj_private|owner_private|permissions/);
  assert.deepEqual(backup([], 0).notes, []);
});

test("backup parser rejects invalid JSON, schema versions, extra fields, secrets and invalid notes", () => {
  const a = note("Safe note");
  const valid = backup([a]);
  for (const raw of [
    null,
    [],
    { ...valid, version: 2 },
    { ...valid, format: "other" },
    { ...valid, sourceRevision: -1 },
    { ...valid, projectId: "foreign" },
    { ...valid, usage: {} },
    { ...valid, permissions: [] },
    { ...valid, notes: [{ ...a, id: "not-a-uuid" }] },
    { ...valid, notes: [{ ...a, archived: true }] },
    { ...valid, notes: [{ ...a, text: "api_key=example123456789" }] },
    { ...valid, notes: [{ ...a, permissions: ["sandbox"] }] },
    { ...valid, notes: [a, a] },
    {
      ...valid,
      notes: Array.from({ length: MAX_NOTES + 1 }, () => note("Safe note", { enabled: false })),
    },
    { ...valid, notes: [note("x".repeat(NOTE_LENGTH + 1))] },
  ])
    assert.throws(() => parseMemoryBackup(JSON.stringify(raw)), /Unsupported or invalid/);
  assert.throws(() => parseMemoryBackup("{"), /valid Aperture/);
  assert.throws(() => parseMemoryBackup(" ".repeat(MEMORY_BACKUP_MAX_BYTES + 1)), /512 KiB/);
  assert.throws(() => parseMemoryBackup("界".repeat(200000)), /512 KiB/);
});

test("the most a project may keep survives an export, also when every character is escaped", () => {
  const notes = Array.from({ length: MAX_NOTES }, () =>
    note(`x${"\u0001".repeat(NOTE_LENGTH - 1)}`),
  );
  const memory = { revision: 1, notes, usage: {} };
  assert.deepEqual(parseMemoryBackup(exportMemoryBackup(memory)).notes, notes);
});

test("default merge never overwrites IDs, skips normalized duplicates, and disables new notes", () => {
  const a = note("Use UTC");
  const b = note("Prefer Café dates", { kind: "Convention" });
  const c = note("Current-only note");
  const d = note("Database solution", { kind: "Solution" });
  const archived = note("Old note", { archived: true, enabled: false });
  const conflict = { ...a, text: "Changed from backup" };
  const duplicate = note("  prefer CAFÉ  dates ", { kind: "Convention" });
  const second = { ...d, id: crypto.randomUUID() };
  const current = { revision: 42, notes: [a, b, c] };
  const file = backup([conflict, duplicate, c, d, second, archived], 1);
  const before = structuredClone(current);
  const fileBefore = structuredClone(file);
  const plan = planMemoryImport(current, file, "merge");
  assert.equal(plan.baseRevision, 42);
  assert.equal(plan.changed, true);
  assert.equal(plan.error, undefined);
  assert.deepEqual(plan.next, [a, b, c, { ...d, enabled: false }, archived]);
  assert.deepEqual(
    plan.rows.map((r) => r.action),
    ["conflict", "duplicate", "unchanged", "add", "duplicate", "add"],
  );
  assert.deepEqual(plan.rows[0]?.after, a);
  assert.deepEqual(current, before);
  assert.deepEqual(file, fileBefore);
  // Repeating a merge never creates another copy of an imported note.
  const repeated = planMemoryImport({ revision: 43, notes: plan.next }, file, "merge");
  assert.equal(repeated.changed, false);
  assert.deepEqual(repeated.next, plan.next);
});

test("merge refuses an over-capacity result rather than importing a partial set", () => {
  const notes = Array.from({ length: MAX_NOTES }, (_, i) => note("Note " + i, { enabled: false }));
  const plan = planMemoryImport({ revision: 2, notes }, backup([note("Another note")]), "merge");
  assert.match(plan.error ?? "", /100-note limit/);
  assert.equal(plan.next.length, MAX_NOTES + 1);
  assert.equal(notes.length, MAX_NOTES);
});

test("full restore shows additions, replacements and removals, preserving backed-up states and order", () => {
  const a = note("Old decision");
  const b = note("Remove current");
  const c = note("New archived", { archived: true, enabled: false });
  const changed = { ...a, text: "Restored decision", enabled: false };
  const file = backup([c, changed], 2);
  const plan = planMemoryImport({ revision: 12, notes: [a, b] }, file, "restore");
  assert.deepEqual(plan.next, file.notes);
  assert.deepEqual(
    plan.rows.map((r) => r.action),
    ["add", "replace", "remove"],
  );
  assert.deepEqual(plan.rows[1]?.before, a);
  assert.deepEqual(plan.rows[2]?.before, b);
  assert.equal(plan.baseRevision, 12);
  assert.equal(plan.changed, true);
  assert.equal(plan.error, undefined);
  const reordered = planMemoryImport({ revision: 9, notes: [a, b] }, backup([b, a]), "restore");
  assert.equal(reordered.changed, true);
  assert.ok(reordered.rows.every((r) => r.action === "unchanged"));
  assert.equal(
    planMemoryImport({ revision: 9, notes: [a, b] }, backup([a, b]), "restore").changed,
    false,
  );
  const empty = planMemoryImport({ revision: 9, notes: [a, b] }, backup([], 0), "restore");
  assert.deepEqual(empty.next, []);
  assert.deepEqual(
    empty.rows.map((r) => r.action),
    ["remove", "remove"],
  );
});
