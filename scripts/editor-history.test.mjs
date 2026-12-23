/**
 * Which file the editor's Ctrl+Z belongs to, as the project changes under it: a
 * renamed file is still the same one, in another project the same path is not.
 * Vite loads the store, since it uses the `@/` alias.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const cacheDir = mkdtempSync(join(tmpdir(), "editor-history-"));
let vite;
/** The app's modules this test calls. */
const app = {};

before(async () => {
  vite = await createServer({
    configFile: false,
    root: ROOT,
    cacheDir,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    resolve: { alias: { "@": join(ROOT, "src") } },
  });
  for (const path of ["editor/session", "workspace/rename-file", "workspace/store"])
    Object.assign(app, await vite.ssrLoadModule(`/src/lib/${path}.ts`));
});

after(async () => {
  await vite?.close();
  rmSync(cacheDir, { recursive: true, force: true });
});

const ws = () => app.useWorkspace.getState();
/** Undo last, or Undo anyway with the words that were shown. */
const undoLast = (agreed) => ws().undoCheckpoint(ws().checkpoints.at(-1)?.id, agreed);
/** The file at a path, as the editor knows it. */
const file = (path) => app.fileKey(path, ws().opened);

beforeEach(() => {
  ws().loadProject("notes", {
    "notes.txt": "one\n",
    "docs/a.md": "# A\n",
    "docs/b.md": "# B\n",
    "README.md": "# Notes\n",
  });
});

test("a renamed file keeps its Ctrl+Z, and so it does when the rename is undone", async () => {
  const [notes, readme] = [file("notes.txt"), file("README.md")];
  assert.equal(await app.renameFile("notes.txt", "todo.txt"), null);
  assert.equal(file("todo.txt"), notes);
  undoLast();
  assert.equal(ws().files["todo.txt"], undefined);
  assert.equal(file("notes.txt"), notes);
  assert.equal(file("README.md"), readme);
});

test("what was typed in a renamed file stays when the rename is undone, and so does its Ctrl+Z", async () => {
  const notes = file("notes.txt");
  assert.equal(await app.renameFile("notes.txt", "todo.txt"), null);
  ws().writeFile("todo.txt", "one, typed\n");
  assert.deepEqual(undoLast().newer, ["notes.txt"]);
  assert.equal(ws().files["todo.txt"], undefined);
  assert.equal(ws().files["notes.txt"], "one, typed\n");
  assert.deepEqual(ws().dirtyPaths, ["notes.txt"]);
  assert.equal(file("notes.txt"), notes);
});

test("a rename is not undone over a new file at the old name, unless the person agrees", async () => {
  const notes = file("notes.txt");
  assert.equal(await app.renameFile("notes.txt", "todo.txt"), null);
  ws().createFile("notes.txt", "new\n");
  const { inTheWay } = undoLast();
  assert.equal(inTheWay, "notes.txt was made again since, and would be replaced.");
  assert.equal(ws().files["notes.txt"], "new\n");
  assert.equal(undoLast(inTheWay).ok, true);
  assert.equal(ws().files["notes.txt"], "one\n");
  assert.equal(ws().files["todo.txt"], undefined);
  assert.equal(file("notes.txt"), notes);
});

test("every file of a moved folder keeps its own, there and back", async () => {
  const [a, b] = [file("docs/a.md"), file("docs/b.md")];
  assert.equal(await app.renameFolder("docs", "guide"), null);
  assert.deepEqual([file("guide/a.md"), file("guide/b.md")], [a, b]);
  undoLast();
  assert.deepEqual([file("docs/a.md"), file("docs/b.md")], [a, b]);
});

test("a new file at a renamed file's old name is another file", async () => {
  const notes = file("notes.txt");
  assert.equal(await app.renameFile("notes.txt", "todo.txt"), null);
  ws().createFile("notes.txt", "one\n");
  assert.notEqual(file("notes.txt"), notes);
  assert.equal(file("todo.txt"), notes);
});

test("writing, creating and deleting files changes no other file's Ctrl+Z", () => {
  const readme = file("README.md");
  ws().writeFile("README.md", "# Notes, longer\n");
  ws().createFile("new.txt", "");
  ws().deleteFile("notes.txt");
  assert.equal(file("README.md"), readme);
});

for (const [what, open] of [
  ["another project", () => ws().loadProject("other", { "README.md": "# Other\n" })],
  ["the demo", () => ws().loadDemo()],
  [
    "the copy saved to the account",
    () => ws().adoptRemote("notes", { "README.md": "# Saved\n" }, 2),
  ],
])
  test(`after opening ${what}, the same path is another file`, () => {
    const readme = file("README.md");
    open();
    assert.notEqual(file("README.md"), readme);
  });
