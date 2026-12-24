import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { startModelStandIn } from "./model-stand-in.mjs";

const script = fileURLToPath(new URL("agent-bench.mjs", import.meta.url));

/** Runs the benchmark with a stand-in where xAI is, and no way to any other provider. */
const bench = (model, args, key = "key") =>
  new Promise((resolve) => {
    const { CI: _, ...env } = process.env;
    const paid = {
      APERTURE_BENCH_KEY: key,
      APERTURE_TEST_MODEL_URL: model.url,
      NODE_OPTIONS: `--import ${new URL("model-stand-in.mjs", import.meta.url)}`,
    };
    execFile(process.execPath, [script, ...args], { env: { ...env, ...paid } }, (error, out, err) =>
      resolve({ code: error?.code ?? 0, says: (err || out).trim() }),
    );
  });

test("a paid run needs a limit, a key and a provider's own name", async () => {
  const model = await startModelStandIn();
  const refused = async (args, says, key) =>
    assert.deepEqual(await bench(model, args, key), { code: 1, says });
  try {
    await refused(["--real", "grok"], "--real needs a limit: --max-tokens <number>.");
    await refused(
      ["--real", "grok", "--max-tokens", "9"],
      "--real needs your key in APERTURE_BENCH_KEY.",
      "",
    );
    // Not to xAI, whose address the app takes for a name it does not know.
    await refused(
      ["--real", "claude", "--max-tokens", "9"],
      "No such provider: claude. Take grok, openai, anthropic, gemini, deepseek.",
    );
    assert.equal(model.calls.length, 0);
  } finally {
    model.close();
  }
});
