import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertCommunityRelease } from "./community-release.ts";

test("the release guard checks the selected revision independently of the working copy", (t) => {
  const cwd = mkdtempSync(join(tmpdir(), "community-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "-q");
  const write = (path, content) => writeFileSync(join(cwd, path), content);
  const snapshot = () => {
    git("add", ".");
    return git("write-tree");
  };
  write("LICENSE", "MIT");
  assert.throws(() => assertCommunityRelease(snapshot(), cwd), /refused/);
  mkdirSync(join(cwd, "scripts"));
  mkdirSync(join(cwd, "src"));
  write("scripts/community-release.ts", "// guard");
  write("src/editor.ts", "export const editor = true");
  const clean = snapshot();
  write("src/editor.ts", "export const url = 'https://api.polar.sh/'");
  const mixed = snapshot();
  assert.doesNotThrow(() => assertCommunityRelease(clean, cwd));
  write("src/editor.ts", "// clean");
  write(".env.production", "EXAMPLE=1");
  assert.throws(() => assertCommunityRelease(snapshot(), cwd), /restricted path/);
  assert.throws(() => assertCommunityRelease(mixed, cwd), /payment integration/);
  assert.throws(() => assertCommunityRelease("0".repeat(40), cwd), /Cannot inspect/);
});
test("community source tree contains no provider integration", () => {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assertCommunityRelease(head);
});
