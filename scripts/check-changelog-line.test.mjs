import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  hasNoChangelogReason,
  isProductFile,
  missingChangelog,
  report,
} from "./check-changelog-line.mjs";

const SCRIPT = fileURLToPath(new URL("./check-changelog-line.mjs", import.meta.url));

test("product files are source, server, migrations, public and package source; not tests, data or docs", () => {
  for (const p of [
    "src/components/bot/summon.tsx",
    "migrations/0003_x.sql",
    "public/robots.txt",
    "packages/agent-check/src/cli.ts",
  ]) {
    assert.equal(isProductFile(p), true, p);
  }
  for (const p of [
    "src/lib/release-url.test.ts",
    "src/lib/bot/scoreboard-data.json",
    "README.md",
    "docs/releases/0.31.0.md",
    "scripts/e2e-demo.mjs",
    ".github/workflows/ci.yml",
    "AGENTS.project.md",
  ]) {
    assert.equal(isProductFile(p), false, p);
  }
});

test("a product change without a changelog line is reported, with the files", () => {
  const files = missingChangelog(
    ["src/components/bot/summon.tsx", "src/lib/a.test.ts"],
    ["Escape closes the panel"],
  );
  assert.deepEqual(files, ["src/components/bot/summon.tsx"]);
  assert.match(report(files), /No changelog: <why>/);
});

test("a changelog line, a reasoned exemption, or a change nobody can see passes", () => {
  assert.deepEqual(missingChangelog(["src/a.ts", "CHANGELOG.md"], ["x"]), []);
  assert.deepEqual(
    missingChangelog(["src/a.ts"], ["Rename a helper\n\nNo changelog: internal rename"]),
    [],
  );
  assert.deepEqual(missingChangelog(["src/a.test.ts", "README.md"], ["x"]), []);
});

test("an exemption needs a reason", () => {
  assert.equal(hasNoChangelogReason(["No changelog:"]), false);
  assert.equal(hasNoChangelogReason(["fix\n\nno changelog: tests only"]), true);
});

test("run without a range it is a usage error", () => {
  const run = spawnSync("node", [SCRIPT], { encoding: "utf8" });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /usage/);
});
