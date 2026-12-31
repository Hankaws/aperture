import assert from "node:assert/strict";
import test from "node:test";
import { coordinateBuilders, planBuilders, stagedFiles } from "./coordinator.ts";
import type { WorkerSpec } from "./crew.ts";
import type { AgentResult } from "./types.ts";
import type { ProposedEdit } from "../workspace/types.ts";

const worker = (path: string, after?: string): WorkerSpec => ({
  label: path,
  files: [path],
  steps: [],
  after,
});
const edit = (path: string, newText = "new"): ProposedEdit => ({
  id: path,
  path,
  oldText: "old",
  newText,
  description: "test",
  status: "pending",
});
const success = (...edits: ProposedEdit[]) => ({
  ok: true as const,
  text: "ok",
  edits,
  traces: [],
});
function execute(
  team: WorkerSpec[],
  launch: Parameters<typeof coordinateBuilders>[4],
  signal?: AbortSignal,
  deadline = Date.now() + 60000,
) {
  const plan = planBuilders(team);
  assert.ok(plan.ok);
  return coordinateBuilders(team, plan, deadline, signal, launch, () => {});
}
test("reject duplicate owners, missing prerequisites and cycles before dispatch", () => {
  for (const team of [
    [worker("a"), worker("a")],
    [worker("a", "z")],
    [worker("a", "a")],
    [worker("a", "b"), worker("b", "a")],
  ])
    assert.equal(planBuilders(team).ok, false);
});
test("independent workers start together and dependencies receive only their own chain", async () => {
  const team = [worker("b", "a"), worker("c"), worker("a")];
  const calls: number[] = [];
  const results = await execute(team, async (i, upstream) => {
    calls.push(i);
    await Promise.resolve();
    if (i !== 0) assert.deepEqual(calls, [1, 2]);
    if (i === 0)
      assert.deepEqual(
        upstream.map((e) => e.path),
        ["a"],
      );
    return success(edit(team[i]!.files[0]!));
  });
  assert.deepEqual(calls, [1, 2, 0]);
  assert.ok(results.every((r) => r.ok));
});
test("transitive changes and deletes are staged without mutating the source", async () => {
  const files = [
    { path: "a", content: "old" },
    { path: "b", content: "old" },
  ];
  const team = [worker("a"), worker("b", "a"), worker("c", "b")];
  const results = await execute(team, async (i, upstream) => {
    if (i === 2) assert.deepEqual(stagedFiles(files, upstream), [{ path: "a", content: "new" }]);
    return success({ ...edit(team[i]!.files[0]!), deleted: i === 1 });
  });
  assert.ok(results.every((r) => r.ok));
  assert.equal(files[0]?.content, "old");
});
test("budget denial, partial work, consent and conflicts block descendants only", async () => {
  const cases: AgentResult[] = [
    { ok: false, error: "Budget exhausted" },
    { ...success(), incomplete: true },
    {
      ...success(),
      sandboxApproval: {
        script: "check",
        body: "",
        hosts: [],
        projectId: null,
        workspaceHash: "a".repeat(64),
        workspacePaths: [],
      },
    },
    {
      ...success(),
      verify: { script: "check", status: "failed", detail: "failed", rechecked: false },
    },
    success(edit("a"), edit("a", "other")),
    success(edit("b")),
  ];
  for (const first of cases) {
    const calls: number[] = [];
    const result = await execute([worker("a"), worker("b", "a"), worker("c")], async (i) => {
      calls.push(i);
      return i === 0 ? first : success(edit("c"));
    });
    assert.deepEqual(calls, [0, 2]);
    assert.equal(result[1]?.ok, false);
    assert.equal(result[2]?.ok, true);
  }
});
test("a builder whose tests were failing before its change does not hold up the next", async () => {
  const calls: number[] = [];
  await execute([worker("a"), worker("b", "a")], async (i) => {
    calls.push(i);
    if (i > 0) return success(edit("b"));
    return {
      ...success(edit("a")),
      verify: { script: "test", status: "failed", detail: "failed", preexisting: true },
    };
  });
  assert.deepEqual(calls, [0, 1]);
});
test("deadline, rejection and cancellation do not start downstream work", async () => {
  const team = [worker("a"), worker("b", "a")];
  const controller = new AbortController();
  let starts = 0;
  await execute(
    team,
    async () => {
      starts++;
      return success();
    },
    undefined,
    Date.now(),
  );
  assert.equal(starts, 0);
  await execute(team, async () => {
    starts++;
    throw new Error("refused");
  });
  assert.equal(starts, 1);
  await execute(
    team,
    async () => {
      starts++;
      controller.abort();
      return success();
    },
    controller.signal,
  );
  assert.equal(starts, 2);
});
