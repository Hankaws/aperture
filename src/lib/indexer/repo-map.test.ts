import assert from "node:assert/strict";
import test from "node:test";
import { repoMap } from "./repo-map.ts";

test("repo map lists symbols and skips lockfiles", () => {
  const map = repoMap({
    "src/store.ts": "export function listTasks() {\n  return [];\n}\nexport class TaskStore {}\n",
    "package-lock.json": "{}\n",
    "README.md": "# Tasks\n\nHello\n",
  });
  assert.match(map, /src\/store\.ts — listTasks:1, TaskStore:4/);
  assert.match(map, /README\.md — Tasks:1/);
  assert.doesNotMatch(map, /package-lock/);
});

test("a file with many names shows its functions and classes before its constants", () => {
  const constants = Array.from({ length: 12 }, (_, i) => `const LIMIT_${i} = ${i};\n`).join("");
  const map = repoMap({
    "src/guards.ts": `${constants}export type Row = {};\nexport class Guard {\n  check() {\n    setBusy(true);\n    return (\n      1\n    );\n  }\n}\n`,
  });
  assert.match(map, /LIMIT_8:9, Row:13, Guard:14, check:15$/);
  // A call is not a name the file declares.
  assert.doesNotMatch(map, /Busy|return/);
});

test("a project that does not fit starts with the files closest to the task", () => {
  const files = Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => [
      `src/f${String(i).padStart(2, "0")}.ts`,
      `export function action${i}() {}\n`,
    ]),
  );
  let asked = 0;
  const closest = () => {
    asked++;
    return ["src/f41.ts", "gone.ts", "src/f07.ts"];
  };
  const lines = repoMap(files, closest, 400).split("\n");
  assert.deepEqual(lines.slice(0, 3), [
    "src/f41.ts — action41:1",
    "src/f07.ts — action7:1",
    "src/f00.ts — action0:1",
  ]);
  assert.equal(lines.at(-1), `… ${lines.length - 1} of 60 files, the closest first`);
  assert.ok(lines.length > 10 && lines.length < 20);
  // One that fits is shown whole, in order, without working out what is close.
  assert.equal(repoMap(files, closest, 5_000).split("\n").length, 60);
  assert.equal(asked, 1);
});
