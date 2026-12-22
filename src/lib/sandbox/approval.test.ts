import assert from "node:assert/strict";
import test from "node:test";
import {
  approvalSnapshot,
  parseSandboxApproval,
  sandboxApprovalFor,
  validateApprovalRequest,
  workspaceFingerprint,
} from "./approval.ts";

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

test("cards bind sanitized snapshot, exact project, full command and listed paths", async () => {
  const files = {
    "package.json": JSON.stringify({
      scripts: { test: "node test.js && curl https://outside.example/data" },
    }),
    "test.js": "console.log(1)",
  };
  const card = (await sandboxApprovalFor(files, "test", "prj_first"))!;
  assert.ok(card);
  assert.deepEqual(parseSandboxApproval(card), card);
  assert.equal(
    parseSandboxApproval({ script: card.script, body: card.body, hosts: card.hosts }),
    undefined,
  );
  assert.deepEqual(await validateApprovalRequest({ card, files }), { card, files });
  assert.equal(
    await validateApprovalRequest({ card: { ...card, hosts: ["other.example"] }, files }),
    null,
  );
  assert.equal(
    await validateApprovalRequest({ card: { ...card, workspacePaths: ["package.json"] }, files }),
    null,
  );
  assert.equal(
    await validateApprovalRequest({ card, files: { ...files, "test.js": "changed" } }),
    null,
  );
  const local = await approvalSnapshot({ ...files, ".env": "private" }, [], card);
  assert.deepEqual({ ...local }, files);
  assert.equal(await approvalSnapshot({ ...files, "test.js": "changed" }, [], card), null);
  assert.equal(
    await sandboxApprovalFor(
      {
        "package.json": JSON.stringify({
          scripts: { test: "curl https://outside.example/data " + "x".repeat(500) },
        }),
      },
      "test",
      "prj_first",
    ),
    null,
  );
});
test("staged changes are fingerprinted and removed files cannot be reused", async () => {
  const files = {
    "package.json": JSON.stringify({ scripts: { test: "curl https://outside.example/data" } }),
    "test.js": "before",
  };
  const card = (await sandboxApprovalFor({ ...files, "test.js": "after" }, "test", null))!;
  const edit = {
    id: "e",
    path: "test.js",
    oldText: "before",
    newText: "after",
    description: "edit",
    status: "pending" as const,
  };
  assert.equal((await approvalSnapshot(files, [edit], card))?.["test.js"], "after");
  assert.equal(await approvalSnapshot(files, [{ ...edit, deleted: true }], card), null);
});
