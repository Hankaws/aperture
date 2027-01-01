/** Run the separate fixed invariant suite; scripted only, no update/provider flags. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "rolldown";

const root = fileURLToPath(new URL("..", import.meta.url));
const folder = join(root, "src/lib/bench/agent/extension");
function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

async function main() {
  if (process.argv.length !== 2) {
    fail("The extension is scripted-only and takes no arguments.");
    return;
  }
  // No provider options or keys, and no automatic manifest/baseline update.
  const cache = join(root, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "agent-extension-"));
  try {
    await build({
      input: {
        drive: join(folder, "drive.ts"),
        baseline: join(root, "src/lib/bench/agent/baseline.ts"),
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
    const { EXTENSION_TASKS, extensionManifest, runExtensionTask } = await import(
      pathToFileURL(join(dir, "drive.mjs")).href
    );
    const { drops } = await import(pathToFileURL(join(dir, "baseline.mjs")).href);
    const identity = extensionManifest();
    if (
      readFileSync(join(folder, "manifest.json"), "utf8") !==
      JSON.stringify(identity, null, 2) + "\n"
    ) {
      fail("Extension corpus identity differs from its frozen manifest.");
      return;
    }
    console.log(
      `Extension ${identity.suite}: ${identity.tasks.length} tasks, manifest ${identity.sha256}`,
    );
    const results = [];
    for (const task of EXTENSION_TASKS) {
      const result = await runExtensionTask(root, task);
      results.push(result);
      // No raw grader output, test names, fixture content or model transcript.
      console.log(
        `  ${result.finished ? "finished" : "UNFINISHED"} ${result.id}  ${result.modelCalls} calls  ${result.retries} retries  ${result.inputTokens} in  ${result.outputTokens} out`,
      );
    }
    const finished = results.filter((result) => result.finished).length;
    const used = results.reduce((sum, result) => sum + result.inputTokens + result.outputTokens, 0);
    console.log(
      `Scripted extension: finished ${finished} of ${results.length} tasks, ${used} tokens (estimated).`,
    );
    const baseline = JSON.parse(readFileSync(join(folder, "baseline.json"), "utf8"));
    if (
      Object.keys(baseline).length !== results.length ||
      results.some(({ id }) => {
        const value = baseline[id];
        return (
          !value ||
          value.finished !== true ||
          !Number.isSafeInteger(value.modelCalls) ||
          value.modelCalls <= 0 ||
          !Number.isSafeInteger(value.retries) ||
          value.retries < 0 ||
          !Number.isSafeInteger(value.inputTokens) ||
          value.inputTokens <= 0
        );
      })
    ) {
      fail("Invalid extension baseline.");
      return;
    }
    if (
      finished !== results.length ||
      drops(results, baseline).length ||
      results.some((result) => result.retries > baseline[result.id].retries)
    )
      fail(
        "Extension results did not meet the frozen completion, call, retry or aggregate input-token limits.",
      );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// Unexpected errors may contain source or held-out diagnostics; fail without exposing them.
main().catch(() => fail("Extension evaluation could not complete."));
