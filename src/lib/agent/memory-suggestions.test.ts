import assert from "node:assert/strict";
import test from "node:test";
import type { ChatMessage, ProposedEdit } from "../workspace/types.ts";
import { approvedMemory, suggestMemory } from "./memory-suggestions.ts";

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
  assert.throws(
    () => approvedMemory(first, { kind: "Convention", text: " KEEP time in   UTC. " }),
    /already exists/,
  );
  assert.throws(() => approvedMemory(first, { kind: "Solution", text: "password=example12345" }));
  const next = approvedMemory(first, { kind: "Convention", text: "Use ISO timestamps." });
  assert.equal(next.notes.length, 2);
  assert.equal(first.notes.length, 1);
});
