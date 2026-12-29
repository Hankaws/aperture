import assert from "node:assert/strict";
import { test } from "node:test";
import { fileListOf, keepFileList, writeWorkspaceFile } from "./file-list.ts";

test("write keeps fileList identity when paths are unchanged", () => {
  const files = { "src/a.ts": "a", "src/b.ts": "b" };
  const list = fileListOf(files);
  const next = keepFileList(list, { ...files, "src/a.ts": "changed" });
  assert.equal(next, list);
});

test("create and delete replace fileList", () => {
  const files = { "src/a.ts": "a" };
  const list = fileListOf(files);
  const created = keepFileList(list, { ...files, "notes.md": "# hi" });
  assert.notEqual(created, list);
  assert.deepEqual(created, ["notes.md", "src/a.ts"]);
  const deleted = keepFileList(created, { "src/a.ts": "a" });
  assert.notEqual(deleted, created);
  assert.deepEqual(deleted, ["src/a.ts"]);
});

test("typing reuses paths, while a first write inserts the path in sorted order", () => {
  const files = { "b.ts": "", "d.ts": "d" };
  const paths = fileListOf(files);
  const edit = writeWorkspaceFile(files, paths, "b.ts", "updated");
  assert.equal(edit.fileList, paths);
  assert.equal(edit.files["b.ts"], "updated");
  assert.equal(files["b.ts"], "");
  const created = writeWorkspaceFile(edit.files, paths, "c.ts", "new");
  assert.deepEqual(created.fileList, ["b.ts", "c.ts", "d.ts"]);
  assert.deepEqual(paths, ["b.ts", "d.ts"]);
  const inherited = writeWorkspaceFile(files, paths, "constructor", "new");
  assert.deepEqual(inherited.fileList, ["b.ts", "constructor", "d.ts"]);
});
