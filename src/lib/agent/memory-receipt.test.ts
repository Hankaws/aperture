import assert from "node:assert/strict";
import test from "node:test";
import {
  backgroundReceiptsForProject,
  parseBackgroundMemoryReceipts,
  prepareMemoryContext,
  receiptForCompletedContext,
  receiptForProject,
  parseMemoryReceipt,
} from "./memory-receipt.ts";
import { selectMemory } from "./memory-retrieval.ts";
import type { MemoryNote, ProjectMemory } from "./project-memory.ts";

function note(text: string, kind: MemoryNote["kind"] = "Solution", enabled = true): MemoryNote {
  return { id: crypto.randomUUID(), kind, text, enabled };
}

test("receipt describes the exact saved revision and ordered selection without note or task text", () => {
  const a = note("Fix timezone");
  const b = note("Private database note");
  const c = note("Private convention", "Convention");
  const d = note("Private disabled", "Decision", false);
  const memory: ProjectMemory = { revision: 7, notes: [a, b, c, d] };
  const before = structuredClone(memory);
  const snapshot = prepareMemoryContext(memory, "prj_first", "database task", "server");
  const actual = selectMemory(memory.notes, "database task");
  assert.equal(snapshot.context, actual.context);
  assert.deepEqual(snapshot.receipt, {
    projectId: "prj_first",
    revision: 7,
    source: "server",
    characters: actual.context.length,
    entries: [
      { id: c.id, category: c.kind },
      { id: b.id, category: b.kind },
      { id: a.id, category: a.kind },
    ],
  });
  assert.doesNotMatch(JSON.stringify(snapshot.receipt), /private|timezone|database|task/i);
  assert.deepEqual(memory, before);
  assert.deepEqual(receiptForProject(snapshot.receipt, "prj_first"), snapshot.receipt);
});

test("local receipt includes only selected IDs within the budget", () => {
  const c = note("Use UTC", "Convention");
  const long = note("database ".repeat(70));
  const memory = { revision: 2, notes: [long, c] };
  const snapshot = prepareMemoryContext(memory, "prj_first", "database", "local", 100);
  assert.equal(snapshot.receipt.source, "local");
  assert.deepEqual(snapshot.receipt.entries, [{ id: c.id, category: c.kind }]);
  assert.equal(snapshot.receipt.characters, snapshot.context.length);
  assert.deepEqual(
    prepareMemoryContext({ revision: 0, notes: [] }, "prj_first", "", "server").receipt,
    {
      projectId: "prj_first",
      revision: 0,
      source: "server",
      entries: [],
      characters: 0,
    },
  );
});

test("receipts require matching scope, bounded values, distinct IDs and metadata-only entries", () => {
  const { receipt } = prepareMemoryContext(
    { revision: 1, notes: [note("private")] },
    "prj_first",
    "",
    "server",
  );
  const entry = receipt.entries[0]!;
  assert.equal(receiptForProject(receipt, "prj_other"), undefined);
  assert.equal(receiptForProject(receipt, null), undefined);
  for (const bad of [
    { ...receipt, text: "private" },
    { ...receipt, entries: [{ ...entry, note: "private" }] },
    { ...receipt, entries: [entry, entry] },
    { ...receipt, revision: -1 },
    { ...receipt, revision: 0 },
    { ...receipt, characters: 4001 },
    { ...receipt, characters: 0 },
    { ...receipt, source: "external" },
    { ...receipt, entries: [] },
    { ...receipt, entries: [{ ...entry, id: "not a UUID" }] },
  ])
    assert.equal(parseMemoryReceipt(bad), undefined);
});

test("only a completed model step with matching project and context size can attach a receipt", () => {
  const { receipt, context } = prepareMemoryContext(
    { revision: 3, notes: [note("private")] },
    "prj_first",
    "",
    "local",
  );
  assert.deepEqual(receiptForCompletedContext(receipt, "prj_first", context, true), receipt);
  assert.equal(receiptForCompletedContext(receipt, "prj_first", context, false), undefined);
  assert.equal(receiptForCompletedContext(receipt, "prj_other", context, true), undefined);
  assert.equal(receiptForCompletedContext(receipt, "prj_first", "", true), undefined);
  assert.equal(receiptForCompletedContext(undefined, "prj_first", context, true), undefined);
});

test("background receipts preserve ordered initial and fix snapshots without confusing missing turns", () => {
  const first = prepareMemoryContext(
    { revision: 4, notes: [note("private initial")] },
    "prj_first",
    "",
    "server",
  ).receipt;
  const fix = prepareMemoryContext(
    { revision: 5, notes: [note("private fix")] },
    "prj_first",
    "",
    "local",
  ).receipt;
  const receipts = [
    { turn: "initial", receipt: first },
    { turn: "fix", receipt: fix },
  ];
  assert.deepEqual(backgroundReceiptsForProject(receipts, "prj_first"), receipts);
  assert.deepEqual(backgroundReceiptsForProject([receipts[1]], "prj_first"), [receipts[1]]);
  assert.equal(backgroundReceiptsForProject(receipts, "prj_other"), undefined);
  assert.equal(backgroundReceiptsForProject(receipts, null), undefined);
  for (const bad of [
    [],
    [receipts[1], receipts[0]],
    [receipts[0], receipts[0]],
    [...receipts, receipts[0]],
    [receipts[0], { turn: "fix", receipt: { ...fix, projectId: "prj_other" } }],
    [{ ...receipts[0], privateText: "private" }],
    [{ turn: "initial", receipt: { ...first, noteText: "private" } }],
  ])
    assert.equal(parseBackgroundMemoryReceipts(bad), undefined);
  assert.doesNotMatch(JSON.stringify(receipts), /private initial|private fix/);
});
