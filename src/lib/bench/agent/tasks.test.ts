import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { applySearchReplace } from "../../agent/apply-edit.ts";
import { FIXTURES, type BenchEdit } from "../cases.ts";
import { acceptNames, executeApart, grade } from "./grade.ts";
import { EXTRA_TASKS } from "./extra.ts";
import { AGENT_TASKS as scripted, type AgentTask } from "./tasks.ts";

const AGENT_TASKS = [...scripted, ...EXTRA_TASKS];
const root = fileURLToPath(new URL("../../../..", import.meta.url));

function apply(task: AgentTask, edits: BenchEdit[], remove: string[] = []) {
  const files: Record<string, string> = { ...FIXTURES[task.fixture] };
  for (const edit of edits) {
    const applied = applySearchReplace(files[edit.path] ?? "", edit.search, edit.replace);
    assert.ok(applied.ok, `${task.id}: ${edit.path} does not apply`);
    files[edit.path] = applied.next;
  }
  for (const path of remove) delete files[path];
  return files;
}

test("every task has its own id and tests the project does not already have", () => {
  assert.equal(AGENT_TASKS.length, 50);
  assert.equal(new Set(AGENT_TASKS.map((task) => task.id)).size, AGENT_TASKS.length);
  for (const task of AGENT_TASKS) {
    const names = acceptNames(task);
    assert.ok(names.length > 0, task.id);
    for (const name of names) assert.ok(name.startsWith("accept: "), `${task.id}: ${name}`);
    for (const path of Object.keys(task.accept))
      assert.equal((FIXTURES[task.fixture] as Record<string, string>)[path], undefined, path);
  }
});

for (const task of AGENT_TASKS)
  test(`${task.id}: the known answer finishes it; a believable mistake and doing nothing do not`, async () => {
    const { edits, remove } = task.solution;
    assert.deepEqual(await grade(root, task, apply(task, edits, remove)), []);
    assert.notDeepEqual(await grade(root, task, apply(task, task.wrong)), []);
    assert.notDeepEqual(await grade(root, task, { ...FIXTURES[task.fixture] }), []);
  });

test("code under test sees no environment and cannot read files", async () => {
  process.env.APERTURE_BENCH_PROBE = "secret";
  const run = executeApart(root);
  const probe = (expression: string) =>
    run(
      `const process = __host.report.constructor("return process")();
       let output; try { output = String(${expression}); } catch (error) { output = error.code; }
       __host.report({ type: "done", output });`,
      2_000,
    );
  assert.equal((await probe("process.env.APERTURE_BENCH_PROBE")).output, "undefined");
  assert.equal(
    (
      await probe(
        `process.getBuiltinModule("fs").readFileSync(${JSON.stringify(root)} + "/package.json")`,
      )
    ).output,
    "ERR_ACCESS_DENIED",
  );
  delete process.env.APERTURE_BENCH_PROBE;
});
