import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { baselineOf, drops } from "./baseline.ts";
import type { TaskResult } from "./drive.ts";
import { AGENT_TASKS } from "./tasks.ts";

const result = (id: string, more: Partial<TaskResult> = {}): TaskResult => ({
  id,
  finished: true,
  why: [],
  modelCalls: 3,
  retries: 0,
  inputTokens: 1000,
  outputTokens: 100,
  unreported: 0,
  ms: 5,
  ...more,
});

test("a run as good as the baseline, or better, is no drop", () => {
  const baseline = baselineOf([result("a"), result("b", { finished: false })]);
  assert.deepEqual(drops([result("a"), result("b", { finished: false })], baseline), []);
  assert.deepEqual(drops([result("a", { modelCalls: 2, ms: 9000 }), result("b")], baseline), []);
  assert.deepEqual(drops([result("a", { inputTokens: 1100 }), result("b")], baseline), []);
});

test("an unfinished task, an extra model call, longer prompts and a missing task are drops", () => {
  const baseline = baselineOf([result("a"), result("b")]);
  assert.deepEqual(drops([result("a", { finished: false }), result("b")], baseline), [
    "a: no longer finishes",
  ]);
  assert.deepEqual(drops([result("a", { modelCalls: 4 }), result("b")], baseline), [
    "a: 4 model calls, was 3",
  ]);
  assert.deepEqual(drops([result("a", { inputTokens: 1300 }), result("b")], baseline), [
    "Prompts: about 2300 tokens in all, was 2000",
  ]);
  assert.deepEqual(drops([result("a"), result("c")], baseline), [
    "b: no longer in the benchmark",
    "c: has no baseline yet",
  ]);
});

test("the saved baseline covers every task", () => {
  const saved = JSON.parse(readFileSync(new URL("./baseline.json", import.meta.url), "utf8"));
  assert.deepEqual(
    Object.keys(saved),
    AGENT_TASKS.map((task) => task.id),
  );
});
