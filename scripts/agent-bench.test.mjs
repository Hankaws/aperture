import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { answer, startModelStandIn, told } from "./model-stand-in.mjs";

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
    await refused(["--real", "grok"], "--real needs a limit: --max-usd <dollars>.");
    await refused(
      ["--real", "grok", "--max-usd", "9"],
      "--real needs your key in APERTURE_BENCH_KEY.",
      "",
    );
    // Not to xAI, whose address the app takes for a name it does not know.
    await refused(
      ["--real", "claude", "--max-usd", "9"],
      "No such provider: claude. Take grok, openai, anthropic, gemini, deepseek.",
    );
    assert.equal(model.calls.length, 0);
  } finally {
    model.close();
  }
});

test("a paid run stops at its limit, or when a call does not say what it used", async () => {
  const model = await startModelStandIn();
  const paid = ["--real", "grok", "--only", "fix-pagination,delete-route", "--max-usd", "0.05"];
  try {
    // Each costs 1.92 cents at Grok's list price, so the third one goes over.
    model.will(...Array(9).fill(told(answer("Done."))));
    const { says } = await bench(model, paid);
    assert.equal(model.calls.length, 3);
    assert.match(says, /UNFINISHED fix-pagination .* \$0\.058\n/);
    assert.match(
      says,
      /not run {4}delete-route\nStopped at the limit: \$0\.06 of \$0\.05 used\.\n/,
    );
    assert.match(says, /grok: finished 0 of 2 tasks, 27600 tokens, \$0\.06 \(estimated\)\.$/);

    model.calls.length = 0;
    model.will(...Array(9).fill(answer("Done.")));
    assert.match((await bench(model, paid)).says, /\nStopped: the provider did not say/);
    assert.equal(model.calls.length, 1);
  } finally {
    model.close();
  }
});
