import assert from "node:assert/strict";
import { test } from "node:test";
import { latestAssistantPlan, resolveAgentTask } from "./agent-task.ts";
import type { ChatMessage } from "./types.ts";

const planMsg = (over: Partial<ChatMessage> = {}): ChatMessage => ({
  id: "1",
  role: "assistant",
  content: "plan",
  createdAt: 1,
  plan: [
    { id: "a", content: "Read store", status: "completed" },
    { id: "b", content: "Fix off-by-one", status: "in_progress" },
  ],
  ...over,
});

test("latestAssistantPlan picks the live step", () => {
  const { current, awaiting } = latestAssistantPlan([planMsg({ awaitingBuild: true })]);
  assert.equal(current?.content, "Fix off-by-one");
  assert.equal(awaiting, true);
});

test("resolveAgentTask needs you when a plan is waiting", () => {
  const task = resolveAgentTask({
    running: false,
    indexing: false,
    preview: false,
    messages: [planMsg({ awaitingBuild: true })],
  });
  assert.equal(task.kind, "awaiting");
  assert.equal(task.label, "Needs you");
  assert.equal(task.done, 1);
  assert.equal(task.total, 2);
});

test("resolveAgentTask shows the live step while running", () => {
  const task = resolveAgentTask({
    running: true,
    indexing: false,
    preview: false,
    messages: [
      planMsg({ traces: [{ id: "t", name: "grep", args: {}, resultPreview: "", ms: 4 }] }),
    ],
  });
  assert.equal(task.kind, "running");
  assert.equal(task.label, "Planning");
  assert.match(task.detail, /Fix off-by-one/);
});

test("resolveAgentTask labels Building from live status", () => {
  const task = resolveAgentTask({
    running: true,
    indexing: false,
    preview: false,
    messages: [planMsg({ status: "Building…", awaitingBuild: false })],
  });
  assert.equal(task.label, "Building");
});

test("resolveAgentTask needs you while an outside agent waits for an answer", () => {
  const ask = { id: "0", agent: "Helper", kind: "execute", what: "npm test", options: [] };
  const label = (over: object) =>
    resolveAgentTask({
      running: true,
      indexing: false,
      preview: false,
      messages: [planMsg({ status: "Iterating…", permissions: [{ ...ask, ...over }] })],
    });
  assert.deepEqual(
    [label({ ticket: "sealed" }), label({})].map((task) => [task.kind, task.label, task.detail]),
    [
      ["awaiting", "Needs you", "Answer Helper"],
      ["running", "Iterating", "Fix off-by-one"],
    ],
  );
});

test("the count of a plan's steps stands beside the task, not in its words too", () => {
  for (const preview of [true, false]) {
    const plan = [{ id: "a", content: "Read store", status: "pending" as const }];
    const task = resolveAgentTask({
      running: false,
      indexing: false,
      preview,
      messages: [planMsg({ plan })],
    });
    assert.deepEqual([task.done, task.total], [0, 1]);
    assert.doesNotMatch(`${task.label} ${task.detail}`, /\d/);
  }
});
