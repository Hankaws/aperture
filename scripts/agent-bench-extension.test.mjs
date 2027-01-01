import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./agent-bench-extension.mjs", import.meta.url));
test("opt-in scripted extension rejects real provider, update and partial-run flags before evaluation", () => {
  for (const args of [
    ["--real", "openai", "--max-usd", "1"],
    ["--update"],
    ["--only", "tenant-document-isolation"],
  ]) {
    const child = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, APERTURE_BENCH_KEY: "synthetic-probe" },
    });
    assert.equal(child.status, 1);
    assert.equal(child.stdout, "");
    assert.match(child.stderr, /scripted-only and takes no arguments/);
    assert.doesNotMatch(child.stderr, /synthetic-probe/);
  }
});
