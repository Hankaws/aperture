import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "rolldown";
import type { Model } from "../../../../../packages/aperture-bot/src/model.ts";
import { gradeExtension, testNames } from "./grade.ts";
import { EXTENSION_FIXTURES, EXTENSION_TASKS } from "./tasks.ts";

/** Observe the model-facing messages of the actual shared loop, with the same
 * source snapshot/held-out grader separation used by the extension command. */
test("held-out names, paths and content are absent from every model-facing prompt", async () => {
  const root = fileURLToPath(new URL("../../../../..", import.meta.url));
  const cache = join(root, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "extension-boundary-test-"));
  try {
    await build({
      input: {
        drive: join(root, "src/lib/bench/agent/drive.ts"),
        scripted: join(root, "src/lib/bench/agent/scripted.ts"),
      },
      platform: "node",
      cwd: root,
      external: ["typescript"],
      output: {
        dir,
        format: "esm",
        entryFileNames: "[name].mjs",
        chunkFileNames: "[name]-[hash].mjs",
      },
      logLevel: "silent",
    });
    const { runFixtureTask } = (await import(
      pathToFileURL(join(dir, "drive.mjs")).href
    )) as typeof import("../drive.ts");
    const { scriptedSteps } = (await import(
      pathToFileURL(join(dir, "scripted.mjs")).href
    )) as typeof import("../scripted.ts");
    const task = EXTENSION_TASKS[1]!;
    const model = scriptedSteps({
      plan: [
        {
          calls: [
            { name: "list_dir", args: { prefix: "test" } },
            { name: "read_file", args: { path: task.editable[0] } },
          ],
        },
        {
          calls: [
            {
              name: "set_plan",
              args: { entries: [{ content: "Implement the requested invariant" }] },
            },
          ],
        },
      ],
      build: [
        {
          calls: task.solution.edits.map((change) => ({
            name: "propose_edit",
            args: { ...change, description: "Implement the request", confidence: 0.95 },
          })),
        },
      ],
    });
    const hidden = [
      ...Object.keys(task.accept),
      ...testNames(task.accept),
      ...Object.values(task.accept),
    ];
    let calls = 0;
    const checked: Model = async (...args) => {
      const prompt = JSON.stringify(args[1]);
      for (const text of hidden)
        assert.equal(prompt.includes(text), false, "Held-out content in a model prompt.");
      calls++;
      return model(...args);
    };
    const result = await runFixtureTask(
      root,
      task,
      { provider: "replay", apiKey: "" },
      checked,
      EXTENSION_FIXTURES[task.fixture],
      (after) => gradeExtension(root, task, after),
    );
    assert.equal(result.finished, true);
    assert.equal(calls, result.modelCalls);
    assert(calls > 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
