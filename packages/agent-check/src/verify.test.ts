import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { check, parseOptions } from "./main.ts";
import { detectVerification } from "./verify.ts";

test("detects read-only verification scripts and skips duplicates of existing checks", () => {
  const scripts = {
    build: "tsc -b",
    lint: "eslint .",
    typecheck: "tsc --noEmit",
    test: "vitest run && npm run check:imports",
    "check:imports": "node scripts/imports.mjs",
    "golden:check": "node tests/golden/check.mjs",
    verify: "npm run lint && npm run typecheck",
    "check:lint": "eslint .",
    "check:all": "npm run test && npm run golden:check",
    "test:golden": "node tests/golden/other.mjs",
    "check:alias": "npm run golden:check",
    "format:check": 'prettier --check "**/*.{ts,tsx}"',
    "check:api": "node scripts/api.mjs",
    "toolchain:verify": "node scripts/refresh-toolchain.mjs --verify",
    "golden:record": "node tests/golden/record.mjs",
  };
  assert.deepEqual(detectVerification(scripts, "npm run test"), [
    "golden:check",
    "test:golden",
    "format:check",
    "check:api",
  ]);
  assert.deepEqual(detectVerification({ verify: "node scripts/verify.mjs" }), ["verify"]);
});

test("skips mutating, endless, publishing and unknown verification commands, including nested scripts and hooks", () => {
  const skipped: Record<string, unknown> = {
    "check:fix": "eslint . --fix",
    "check:format": "prettier --write .",
    "format:check": "prettier .",
    "check:watch": "node scripts/check.mjs",
    "verify:ui": "vitest",
    "check:snapshots": "vitest run --updateSnapshot",
    "check:update": "node scripts/check.mjs",
    "check:clean": "rm -rf dist",
    "check:dev": "vite dev",
    "check:deploy": "vercel deploy",
    "check:release": "npm publish",
    "check:nested": "npm run helper",
    helper: "node scripts/helper.mjs && npm publish",
    "check:hook": "node scripts/check.mjs",
    "precheck:hook": "rm -rf dist",
    "check:post": "node scripts/check.mjs",
    "postcheck:post": "prettier --write .",
    "check:redirect": "node scripts/check.mjs > output.txt",
    "check:chain": "node scripts/check.mjs; rm -rf dist",
    "check:inline": 'node -e "console.log(1)"',
    "check:unknown": "some-unknown-tool",
    "check:cycle": "npm run check:cycle",
    "check:missing": "npm run missing",
    "check:invalid": 42,
    "check:bad;name": "node scripts/check.mjs",
    deploy: "node scripts/deploy.mjs",
  };
  assert.deepEqual(detectVerification(skipped), []);
});

function fixture(
  baseScripts: Record<string, string>,
  headValue: string,
  baseValue = "ok",
  headScripts = baseScripts,
): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-check-verify-"));
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: baseScripts }));
  writeFileSync(
    join(dir, "verify.cjs"),
    [
      'const fs = require("fs");',
      'const value = fs.readFileSync("value.txt", "utf8").trim();',
      'if (value !== "ok") { console.error("FAIL stale golden snapshot"); process.exit(1); }',
      "",
    ].join("\n"),
  );
  writeFileSync(join(dir, "index.js"), "export const value = 1;\n");
  writeFileSync(join(dir, "value.txt"), baseValue);
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "pull-request");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: headScripts }));
  writeFileSync(join(dir, "index.js"), "export const value = 2;\n");
  writeFileSync(join(dir, "value.txt"), headValue);
  git("add", "-A");
  git("commit", "-q", "-m", "change");
  return dir;
}

const golden = { "golden:check": "node verify.cjs" };

test("reports new verification failures as red and failures already on the base as amber", (t) => {
  const cases = [
    { name: "passes", base: "ok", head: "ok", status: "pass", verdict: "clear" },
    { name: "regression", base: "ok", head: "stale", status: "fail", verdict: "red" },
    { name: "preexisting", base: "stale", head: "stale", status: "warn", verdict: "clear" },
    { name: "fixed", base: "stale", head: "ok", status: "pass", verdict: "clear" },
  ] as const;
  for (const item of cases) {
    const dir = fixture(golden, item.head, item.base);
    try {
      const result = check(parseOptions(["--cwd", dir, "--base", "main"], {}));
      const row = result.rows.find((r) => r.id === "verify:golden:check");
      assert.equal(row?.status, item.status, item.name + "\n" + result.text);
      assert.equal(result.verdict, item.verdict, item.name + "\n" + result.text);
      if (item.status === "fail") assert.match(row!.detail, /Passed on the base.*stale golden/);
      if (item.status === "warn") assert.match(row!.detail, /Already failing before this change/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  const dir = fixture({}, "stale", "ok", golden);
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const added = check(parseOptions(["--cwd", dir, "--base", "main"], {}));
  assert.equal(added.rows.find((r) => r.id === "verify:golden:check")?.status, "fail");
  assert.match(
    added.rows.find((r) => r.id === "verify:golden:check")!.detail,
    /base has no "golden:check"/,
  );
});

test("runs verification in the supplied sandbox and respects disabled tests", () => {
  const calls: string[] = [];
  const dir = fixture(
    { ...golden, test: "node verify-never.cjs", "check:unsafe": "node unsafe.cjs --write" },
    "stale",
  );
  writeFileSync(join(dir, "unsafe.cjs"), 'require("fs").writeFileSync("unsafe-ran", "yes");\n');
  try {
    const options = {
      ...parseOptions(["--cwd", dir, "--base", "main"], {}),
      testRunner: (where: string, script: string) => {
        calls.push(script);
        const value = readFileSync(join(where, "value.txt"), "utf8");
        return {
          ran: true as const,
          passed: script === "test" || value === "ok",
          detail: value === "ok" ? "" : "failed",
          evidence: "",
        };
      },
    };
    const result = check(options);
    assert.equal(
      result.rows.find((r) => r.id === "verify:golden:check")?.status,
      "fail",
      result.text,
    );
    assert.deepEqual(calls, ["test", "golden:check", "golden:check"]);
    calls.length = 0;
    const off = check({ ...options, runTests: false });
    assert.equal(
      off.rows.some((r) => r.id.startsWith("verify:")),
      false,
    );
    assert.deepEqual(calls, []);
    assert.equal(existsSync(join(dir, "unsafe-ran")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
