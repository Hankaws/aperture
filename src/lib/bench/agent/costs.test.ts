import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("offline costs include unsuccessful tasks and reject mismatched runs", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "agent-cost-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const script = fileURLToPath(
    new URL("../../../../scripts/compare-agent-costs.mjs", import.meta.url),
  );
  const results = ["a", "b"].map((id) => ({
    id,
    finished: id === "a",
    inputTokens: 100,
    outputTokens: 50,
  }));
  const run = {
    provider: "openai",
    model: "mock",
    suite: "a".repeat(64),
    limit: 500,
    selected: 2,
    results,
  };
  const write = (name: string, data: unknown) =>
    writeFileSync(join(dir, name), "BENCH_REPORT " + JSON.stringify(data));
  const compare = (...args: string[]) =>
    spawnSync(process.execPath, [script, ...args], { cwd: dir, encoding: "utf8" });
  write("one", run);
  const first = compare("one", "2", "6");
  assert.equal(first.status, 0, first.stderr);
  assert.equal(JSON.parse(first.stdout)[0].usdPerSuccess, 0.001);
  write("none", { ...run, results: results.map((r) => ({ ...r, finished: false })) });
  assert.equal(JSON.parse(compare("none", "2", "6").stdout)[0].usdPerSuccess, null);
  for (const changes of [
    { limit: 501 },
    { suite: "b".repeat(64) },
    { results: results.slice(1) },
    { results: [...results].reverse() },
    { results: results.map((r) => ({ ...r, inputTokens: 0 })) },
  ]) {
    write("other", { ...run, ...changes });
    assert.equal(compare("one", "2", "6", "other", "1", "3").status, 1);
  }
  assert.equal(compare("one", "-1", "3").status, 1);
});
