import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { findProblems, parseLsFiles, trackedProblems } from "./check-tracked-files.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const inGit = (() => {
  try {
    execFileSync("git", ["rev-parse", "--git-dir"], { cwd: ROOT, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

test("a tracked node_modules symlink to another machine's path is reported twice over", () => {
  const entries = parseLsFiles(
    "120000 ed11d75143404bcd0cac92db801c168914f97aaa 0\tnode_modules\n100644 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391 0\tsrc/a.ts\n",
  );
  const problems = findProblems(entries, () => "/home/user/aperture/node_modules");
  assert.equal(problems.length, 2);
  assert.match(problems[0], /git rm --cached node_modules/);
  assert.match(problems[1], /symlink to \/home\/user\/aperture\/node_modules/);
});

test("tracked build output, installed packages and absolute symlinks are reported; relative links are fine", () => {
  const entries = parseLsFiles(
    [
      "100644 aaa 0\t.vercel/output/config.json",
      "100644 bbb 0\tpackages/x/node_modules/y/index.js",
      "120000 ccc 0\tdocs/latest",
      "120000 ddd 0\tdocs/abs",
    ].join("\n"),
  );
  const targets = { ccc: "../README.md", ddd: "/etc/passwd" };
  const problems = findProblems(entries, (sha) => targets[sha]);
  assert.equal(problems.length, 3);
  assert.ok(problems.some((p) => p.startsWith(".vercel/output/config.json")));
  assert.ok(problems.some((p) => p.startsWith("packages/x/node_modules/y/index.js")));
  assert.ok(problems.some((p) => p.startsWith("docs/abs is a symlink")));
});

test("what this repository tracks has none of that", { skip: !inGit }, () => {
  assert.deepEqual(trackedProblems(ROOT), []);
});

test(".gitignore ignores node_modules as a directory and as a symlink", { skip: !inGit }, () => {
  const dir = mkdtempSync(join(tmpdir(), "ignore-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: dir });
    cpSync(join(ROOT, ".gitignore"), join(dir, ".gitignore"));
    mkdirSync(join(dir, "packages/a/node_modules"), { recursive: true });
    writeFileSync(join(dir, "packages/a/node_modules/x.js"), "");
    symlinkSync("/home/user/aperture/node_modules", join(dir, "node_modules"), "junction");
    const status = execFileSync("git", ["status", "--porcelain", "-uall"], {
      cwd: dir,
      encoding: "utf8",
    });
    assert.equal(status.includes("node_modules"), false, status);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
