import assert from "node:assert/strict";
import { test } from "node:test";
import { bestMatches, LOOSE, matchRank } from "./match-rank.ts";

const order = (query: string, files: string[]) =>
  bestMatches(query, files, (path) => path).map(({ item }) => item);

test("a file's own name comes before its folders, and the whole name before a part of it", () => {
  const files = [
    "src/store/cart/total.ts",
    "src/restore.ts",
    "src/ui-store.ts",
    "src/store-hooks.ts",
    "src/lib/store.ts",
    "src/some/tourney.ts",
    "src/index.ts",
  ];
  assert.deepEqual(order("store", files), [
    "src/lib/store.ts",
    "src/store-hooks.ts",
    "src/ui-store.ts",
    "src/restore.ts",
    "src/store/cart/total.ts",
    "src/some/tourney.ts",
  ]);
  assert.deepEqual(order("STORE.ts", files)[0], "src/lib/store.ts");
  assert.deepEqual(order("lib/store", files), ["src/lib/store.ts"]);
});

test("every word typed has to be found, in any order", () => {
  const files = ["src/app/shell.tsx", "src/app-shell.tsx", "src/app.tsx", "src/AppShell.tsx"];
  assert.deepEqual(order("app shell", files), [
    "src/AppShell.tsx",
    "src/app-shell.tsx",
    "src/app/shell.tsx",
  ]);
  assert.deepEqual(order("shell app", files).length, 3);
  assert.equal(matchRank("app nowhere", "src/app.tsx"), null);
});

test("letters with others between them are a loose match, after all others", () => {
  assert.ok(matchRank("apsh", "src/app-shell.tsx")! >= LOOSE);
  assert.ok(matchRank("app", "src/app-shell.tsx")! < LOOSE);
  assert.equal(matchRank("hsap", "src/app-shell.tsx"), null);
});

test("nothing typed keeps every item in its place", () => {
  const files = ["src/long-name.ts", "a.ts", "src/b.ts"];
  assert.deepEqual(order("", files), files);
  assert.deepEqual(order("  ", files), files);
});

test("two equally good files: the one with the shorter path", () => {
  assert.deepEqual(order("index", ["src/pages/shop/index.ts", "src/index.ts"]), [
    "src/index.ts",
    "src/pages/shop/index.ts",
  ]);
});

test("a command is found by its other words, and the shorter of two names comes first", () => {
  const commands = [
    { label: "Download zip", also: "export save" },
    { label: "Open zip", also: "import upload project" },
    { label: "Reset layout" },
  ];
  const found = (query: string) =>
    bestMatches(
      query,
      commands,
      (command) => command.label,
      (command) => command.also,
    ).map(({ item }) => item.label);
  assert.deepEqual(found("zip"), ["Open zip", "Download zip"]);
  assert.deepEqual(found("export"), ["Download zip"]);
  assert.deepEqual(found("upload zip"), ["Open zip"]);
});

test("files that start with a dot are found by their name", () => {
  assert.equal(matchRank(".env", ".env"), 0);
  assert.equal(matchRank("env", ".env.example"), 2);
});
