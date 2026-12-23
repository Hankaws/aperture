import assert from "node:assert/strict";
import { test } from "node:test";
import { collectSymbols, filterSymbols, identifiersIn } from "./workspace-complete.ts";
import type { ProjectSymbol } from "../workspace/types.ts";

const symbol = (
  name: string,
  path: string,
  kind: ProjectSymbol["kind"] = "function",
): ProjectSymbol => ({ path, name, kind });

test("identifiersIn skips keywords", () => {
  assert.deepEqual(identifiersIn("const listTasks = function add() { return true }"), [
    "listTasks",
    "add",
  ]);
});

test("filterSymbols prefers current file prefix matches", () => {
  const hits = collectSymbols(
    [
      symbol("listTasks", "src/store.ts"),
      symbol("listen", "src/index.ts"),
      symbol("Task", "src/store.ts", "class"),
    ],
    "src/store.ts",
    "function listTasks() {}",
  );
  const next = filterSymbols(hits, "list", "src/store.ts");
  assert.equal(next[0]?.name, "listTasks");
});
