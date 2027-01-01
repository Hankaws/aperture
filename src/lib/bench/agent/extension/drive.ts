/** A separate, scripted-only run over the same real loop as the original suite. */
import { runFixtureTask } from "../drive.ts";
import { scriptedSteps } from "../scripted.ts";
import { gradeExtension } from "./grade.ts";
import { extensionManifest } from "./manifest.ts";
import { EXTENSION_FIXTURES, EXTENSION_TASKS, type ExtensionTask } from "./tasks.ts";
import type { BenchEdit } from "../../cases.ts";

const plan = {
  name: "set_plan",
  args: {
    entries: ["Read code", "Implement the invariant", "Verify the change"].map((content) => ({
      content,
    })),
  },
};
const edits = (changes: BenchEdit[]) =>
  changes.map((change) => ({
    name: "propose_edit",
    args: { ...change, confidence: 0.95, description: "Implement the requested invariant" },
  }));

export async function runExtensionTask(root: string, task: ExtensionTask) {
  const retry = task.retry;
  const model = scriptedSteps({
    plan: [
      { calls: task.editable.map((path) => ({ name: "read_file", args: { path } })) },
      { calls: [plan] },
    ],
    build: retry
      ? [
          { calls: edits(retry.first) },
          {
            when: new RegExp(
              "do not pass `npm run test`[\\s\\S]*" +
                retry.failureName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            ),
            calls: edits(retry.repair),
          },
        ]
      : [{ calls: edits(task.solution.edits) }],
  });
  return runFixtureTask(
    root,
    task,
    { provider: "replay", apiKey: "" },
    model,
    EXTENSION_FIXTURES[task.fixture],
    (after) => gradeExtension(root, task, after),
  );
}

export { EXTENSION_TASKS, extensionManifest };
