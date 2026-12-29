import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import {
  expandMentions,
  filterMentions,
  mentionItems,
  mentionQuery,
  parseMentions,
} from "./mentions.ts";

const files = {
  "src/store.ts": "export function listTasks() {}",
  "src/index.ts": "export { listTasks } from './store.ts'",
};

test("catalog leads with @codebase and @repo-map", () => {
  const items = mentionItems(files);
  assert.equal(items[0]?.path, "codebase");
  assert.equal(items[1]?.path, "repo-map");
});

test("parseMentions captures sources and files", () => {
  const found = parseMentions("Fix listTasks in @codebase and @src/store.ts", files);
  assert.deepEqual(found, ["codebase", "src/store.ts"]);
});

test("parseMentions takes a path with whatever it holds, and stops where the sentence goes on", () => {
  const project = {
    "src/routes/$id.tsx": "",
    "app/(shop)/[slug]/page.tsx": "",
    "docs/My notes.md": "",
    "docs/über.md": "",
    "packages/@scope/a.ts": "",
    "src/a.ts": "",
    "src/a.tsx": "",
    ".env.example": "",
  };
  const named = (text: string) => parseMentions(text, project);
  assert.deepEqual(named("Explain @src/a.ts."), ["src/a.ts"]);
  assert.deepEqual(named("(see @src/a.ts), @src/a.tsx: and @.env.example!"), [
    "src/a.ts",
    "src/a.tsx",
    ".env.example",
  ]);
  assert.deepEqual(named("Why is @src/routes/$id.tsx slow?"), ["src/routes/$id.tsx"]);
  assert.deepEqual(named("@app/(shop)/[slug]/page.tsx and @app/(shop)"), [
    "app/(shop)/[slug]/page.tsx",
    "app/(shop)",
  ]);
  assert.deepEqual(named("@docs/My notes.md @docs/über.md @packages/@scope/a.ts"), [
    "docs/My notes.md",
    "docs/über.md",
    "packages/@scope/a.ts",
  ]);
  // No space needs to follow in a language that has none.
  assert.deepEqual(named("修复@src/a.ts的错误"), ["src/a.ts"]);
  assert.deepEqual(named("All of @src/ and @docs."), ["src", "docs"]);
});

test("parseMentions does not take a file for another one that begins the same", () => {
  const project = { "src/a.ts": "", "src/b/c.ts": "" };
  for (const text of ["@src/a.tsx", "@src/a.ts.bak", "@src/a.ts-old", "@src/none.ts", "@src/.env"])
    assert.deepEqual(parseMentions(text, project), [], text);
  assert.deepEqual(parseMentions("mail me@src or @types/node", project), ["src"]);
});

test("parseMentions reads a text full of @ in a moment", () => {
  const long = `${"d/".repeat(190)}a.ts`;
  quickly(() => {
    for (const text of ["@".repeat(8_000), "@d/".repeat(2_700), `@${"d/".repeat(4_000)}`])
      assert.deepEqual(parseMentions(text, { [long]: "" }).slice(1), []);
  });
});

test("expandMentions skips context sources", () => {
  const extra = expandMentions(["codebase", "src/store.ts"], files);
  assert.equal(extra.length, 1);
  assert.equal(extra[0]?.path, "src/store.ts");
});

test("empty @ query shows sources first", () => {
  const hits = filterMentions(mentionItems(files), "");
  assert.equal(hits[0]?.path, "codebase");
  assert.equal(hits[1]?.path, "repo-map");
});

test("the @ menu offers what is named first, not what is short", () => {
  const items = mentionItems({
    "src/index.ts": "",
    "src/lib/fit.ts": "",
    "src/lib/fixtures.ts": "",
    "src/routes/tasks.ts": "",
    "a/f/i/l/e.ts": "",
  });
  const offered = (query: string) => filterMentions(items, query).map((item) => item.path);
  assert.equal(offered("index")[0], "src/index.ts");
  assert.ok(offered("index").includes("codebase"), "found by what it does, behind the file");
  assert.equal(offered("search")[0], "codebase");
  assert.equal(offered("fix")[0], "src/lib/fixtures.ts");
  assert.ok(!offered("file").includes("src/routes/tasks.ts"), "every file was a match for `file`");
});

test("mentionQuery strips @tokens for search", () => {
  assert.equal(mentionQuery("Fix @codebase listTasks off-by-one"), "Fix listTasks off-by-one");
});
