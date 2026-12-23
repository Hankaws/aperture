import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage, ProposedEdit } from "../workspace/types.ts";
import { approvedMemory, prepareMemoryApproval, suggestMemory } from "./memory-suggestions.ts";

const msg: ChatMessage = {
  id: "a",
  role: "assistant",
  createdAt: 1,
  memoryProjectId: "prj_a",
  content: "Architecture decision: Keep time in UTC.",
};
const suggest = (...messages: ChatMessage[]) => suggestMemory(messages, "prj_a");
const edit: ProposedEdit = {
  id: "e",
  path: "src/time.ts",
  description: "Fixed timezone offset handling",
  oldText: "sensitive old source",
  newText: "sensitive new source",
  status: "applied",
};
test("only kept verified fixes produce solutions and no source is copied", () => {
  const fix: ChatMessage = {
    ...msg,
    content: "Done",
    edits: [edit],
    verify: { script: "test", status: "passed", detail: "success" },
  };
  assert.equal(suggest(fix)?.kind, "Solution");
  assert.doesNotMatch(JSON.stringify(suggest(fix)), /sensitive/);
  for (const status of ["pending", "rejected"] as const)
    assert.equal(suggest({ ...fix, edits: [{ ...edit, status }] }), null);
  assert.equal(suggest({ ...fix, verify: undefined }), null);
  assert.equal(suggest({ ...fix, edits: [{ ...edit, path: ".env" }] }), null);
  assert.equal(
    suggest({ ...fix, edits: [{ ...edit, description: "Fix password=sample_secret_123" }] }),
    null,
  );
});
test("repeated failures must match project, check and diagnostic without copying logs", () => {
  const fail: ChatMessage = {
    ...msg,
    verify: {
      script: "types",
      status: "failed",
      detail: "Type error in app.ts:12:4 private_trace",
    },
  };
  const again = {
    ...fail,
    id: "b",
    verify: { ...fail.verify!, detail: "Type error in app.ts:20:7 private_trace" },
  };
  assert.equal(suggest(fail), null);
  assert.equal(suggest(fail, again)?.kind, "Failure");
  assert.doesNotMatch(JSON.stringify(suggest(fail, again)), /private_trace/);
  assert.equal(suggest({ ...fail, memoryProjectId: "prj_b" }, again), null);
  assert.equal(suggest({ ...fail, verify: { ...fail.verify!, script: "other" } }, again), null);
  assert.equal(
    suggest({ ...fail, verify: { ...fail.verify!, detail: "Different failure" } }, again),
    null,
  );
});
test("design suggestions ignore quoted code, secret-like text and stale requests", () => {
  assert.equal(suggest(msg)?.text, "Keep time in UTC.");
  assert.equal(
    suggest({ ...msg, content: "Project convention: Use snake_case." })?.kind,
    "Convention",
  );
  for (const patch of [
    { content: "~~~\n" + msg.content + "\n~~~" },
    { content: "Architecture decision: api_key=notarealkey123" },
    { memoryProjectId: "prj_b" },
    { memorySuggestionState: "dismissed" as const },
    { memorySuggestionState: "saved" as const },
    { failed: true as const },
    { awaitingBuild: true },
    { role: "user" as const },
    { status: "working" },
  ]) {
    assert.equal(suggest({ ...msg, ...patch }), null);
  }
});
test("approval preserves existing notes and revision, rejects duplicates and invalid drafts", () => {
  const first = approvedMemory(
    { revision: 7, notes: [] },
    { kind: "Decision", text: "Keep time in UTC." },
  );
  assert.equal(first.revision, 7);
  assert.equal(first.notes[0]?.enabled, true);
  assert.equal(first.notes[0]?.origin, "suggestion");
  assert.throws(
    () => approvedMemory(first, { kind: "Convention", text: " KEEP time in   UTC. " }),
    /already exists/,
  );
  assert.throws(() => approvedMemory(first, { kind: "Solution", text: "password=example12345" }));
  const next = approvedMemory(first, { kind: "Convention", text: "Use ISO timestamps." });
  assert.equal(next.notes.length, 2);
  assert.equal(first.notes.length, 1);
});

test("related notes require an explicit second approval and are preserved", () => {
  const existing = approvedMemory(
    { revision: 3, notes: [] },
    { kind: "Decision", text: "Use UTC for database timestamps." },
  );
  const draft = { kind: "Decision", text: "Use local for database timestamps." } as const;
  const initial = prepareMemoryApproval(existing, draft);
  assert.equal(initial.status, "review");
  if (initial.status !== "review") assert.fail("Related note was not reviewed");
  assert.deepEqual(initial.review.related, existing.notes);
  assert.equal(existing.notes.length, 1);
  const final = prepareMemoryApproval(existing, draft, initial.review);
  assert.equal(final.status, "ready");
  if (final.status !== "ready") assert.fail("Confirmed note was not approved");
  assert.equal(final.memory.revision, existing.revision);
  assert.deepEqual(final.memory.notes[0], existing.notes[0]);
  assert.equal(final.memory.notes[1]?.text, draft.text);
});

test("a changed revision or edited draft requires a fresh review", () => {
  const existing = approvedMemory(
    { revision: 3, notes: [] },
    { kind: "Decision", text: "Use UTC for database timestamps." },
  );
  const draft = { kind: "Decision", text: "Use local for database timestamps." } as const;
  const initial = prepareMemoryApproval(existing, draft);
  if (initial.status !== "review") assert.fail("Related note was not reviewed");
  assert.equal(
    prepareMemoryApproval({ ...existing, revision: 4 }, draft, initial.review).status,
    "review",
  );
  assert.equal(
    prepareMemoryApproval(
      existing,
      { ...draft, text: "Use GMT for database timestamps." },
      initial.review,
    ).status,
    "review",
  );
});

test("unrelated notes save normally and exact duplicates remain blocked", () => {
  const existing = approvedMemory(
    { revision: 2, notes: [] },
    { kind: "Decision", text: "Use UTC for database timestamps." },
  );
  assert.equal(
    prepareMemoryApproval(existing, { kind: "Convention", text: "Prefer compact navigation." })
      .status,
    "ready",
  );
  assert.throws(
    () => prepareMemoryApproval(existing, { kind: "Convention", text: existing.notes[0]!.text }),
    /already exists/,
  );
});

test("review includes disabled related notes without re-enabling them", () => {
  const current = approvedMemory(
    { revision: 5, notes: [] },
    { kind: "Decision", text: "Use UTC for database timestamps." },
  );
  const existing = { ...current, notes: current.notes.map((n) => ({ ...n, enabled: false })) };
  const draft = { kind: "Decision", text: "Use local for database timestamps." } as const;
  const initial = prepareMemoryApproval(existing, draft);
  if (initial.status !== "review") assert.fail("Disabled related note was not reviewed");
  assert.equal(initial.review.related[0]?.enabled, false);
  const final = prepareMemoryApproval(existing, draft, initial.review);
  if (final.status !== "ready") assert.fail("Confirmed note was not approved");
  assert.equal(final.memory.notes[0]?.enabled, false);
});
