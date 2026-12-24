import assert from "node:assert/strict";
import test from "node:test";
import { memoryTask, subjectOf } from "./subject.ts";

const turn = { instruction: "Build it.", history: [], activePath: null, files: [] };

test("a turn is about its plan and what was asked before, not only its last words", () => {
  const history = [
    { role: "user" as const, content: "Make the header blue" },
    { role: "assistant" as const, content: "Done, the header is blue." },
    { role: "user" as const, content: "Round the tax" },
    { role: "assistant" as const, content: "Here is a plan." },
    { role: "user" as const, content: "Per line, please" },
  ];
  const approvedPlan = [{ id: "1", content: "Change tax.ts", status: "pending" as const }];
  assert.equal(
    subjectOf({ ...turn, history, approvedPlan }),
    "Build it.\nChange tax.ts\nRound the tax\nPer line, please",
  );
  assert.equal(subjectOf(turn), "Build it.");
});

test("the files a note may name: those mentioned, the open one, then the closest to the words", () => {
  const files = [
    { path: "src/tax.ts", content: "export function roundTax(n) {\n  return Math.round(n);\n}\n" },
    { path: "src/header.tsx", content: "export function Header() {\n  return null;\n}\n" },
    { path: "src/open.ts", content: "export const open = 1;\n" },
    ...Array.from({ length: 8 }, (_, i) => ({
      path: `src/round-${i}.ts`,
      content: `export const round${i} = 1;\n`,
    })),
  ];
  const task = memoryTask({
    ...turn,
    instruction: "@src/header.tsx @codebase round the tax",
    activePath: "src/open.ts",
    files,
  });
  assert.equal(task.text, "@src/header.tsx @codebase round the tax");
  const found = task.files();
  assert.deepEqual(found.slice(0, 2), ["src/header.tsx", "src/open.ts"]);
  assert.equal(found.length, 7);
  assert.ok(found.slice(2).includes("src/tax.ts"));
  assert.ok(!found.includes("codebase"));
  assert.deepEqual(memoryTask(turn).files(), []);
});
