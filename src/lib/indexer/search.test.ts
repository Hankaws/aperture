import assert from "node:assert/strict";
import test from "node:test";
import {
  INDEX_CACHE_BYTES,
  PER_FILE,
  clearIndexCache,
  GREP_BUDGET_MS,
  grepFiles,
  grepSearch,
  indexCacheStats,
  indexFiles,
  semanticSearch,
  symbolIndex,
  unsafeGrepPattern,
} from "./search.ts";

test("a rare term outranks a common one (BM25 needs its IDF weight)", () => {
  // Regression: the IDF factor was missing, so a word on every chunk scored
  // exactly like one found in a single place, and each document here tied.
  clearIndexCache();
  const files: Record<string, string> = {
    "rare.md": "# Notes\n\nzygomorphic handler\n",
    "common.md": "# Notes\n\nhandler handler\n",
  };
  for (let i = 0; i < 20; i++) files[`filler${i}.md`] = `# Notes ${i}\n\nhandler for case ${i}\n`;
  const hits = semanticSearch(indexFiles(files), "zygomorphic handler", 5);
  assert.equal(hits[0]?.chunk.path, "rare.md");
});

test("no single file takes more than its share of the results", () => {
  clearIndexCache();
  const many = Array.from(
    { length: 6 },
    (_, i) => `export function sync${i}() {\n  return syncWorkspace(${i});\n}\n`,
  ).join("\n");
  const files = {
    "src/big.ts": many,
    "src/other.ts": "export function syncWorkspace(n) {\n  return n;\n}\n",
  };
  const hits = semanticSearch(indexFiles(files), "sync workspace", 8);
  const fromBig = hits.filter((h) => h.chunk.path === "src/big.ts").length;
  assert.ok(fromBig <= PER_FILE, `big.ts took ${fromBig} slots`);
  assert.ok(hits.some((h) => h.chunk.path === "src/other.ts"));
});

test("an inflected question still finds the code", () => {
  clearIndexCache();
  const files = {
    "src/secrets.ts":
      "/** Strip saved passwords. */\nexport function redactPasswords(text) {\n  return text.replace(/password=\\S+/g, '');\n}\n",
    "src/ui.ts":
      "export function renderButton(label) {\n  return `<button>${label}</button>`;\n}\n",
  };
  const hits = semanticSearch(indexFiles(files), "where do we remove the saved password", 3);
  assert.equal(hits[0]?.chunk.path, "src/secrets.ts");
});

test("a warm index ranks exactly like a cold one", () => {
  const files = {
    "a.ts": "export function alpha() {\n  return beta();\n}\n",
    "b.ts": "export function beta() {\n  return 1;\n}\n",
  };
  clearIndexCache();
  const cold = semanticSearch(indexFiles(files), "alpha beta", 8);
  const warm = semanticSearch(indexFiles(files), "alpha beta", 8);
  assert.deepEqual(
    warm.map((h) => [h.chunk.id, h.score]),
    cold.map((h) => [h.chunk.id, h.score]),
  );
});

test("an edited file is re-chunked, not served stale", () => {
  clearIndexCache();
  indexFiles({ "a.ts": "export function alpha() {\n  return 1;\n}\n" });
  const after = indexFiles({ "a.ts": "export function gamma() {\n  return 2;\n}\n" });
  const names = after.map((c) => c.name);
  assert.ok(names.includes("gamma"));
  assert.ok(!names.includes("alpha"), "stale chunk served from the cache");
});

test("the cache stays inside its byte budget", () => {
  clearIndexCache();
  const size = Math.floor(INDEX_CACHE_BYTES / 4);
  for (let i = 0; i < 10; i++) indexFiles({ [`f${i}.md`]: `# H\n\n${"x".repeat(size)}` });
  assert.ok(
    indexCacheStats().bytes <= INDEX_CACHE_BYTES,
    `cache holds ${indexCacheStats().bytes} bytes`,
  );
  // The most recent file survives eviction.
  assert.ok(indexCacheStats().files >= 1);
});

test("the editor's index has the same chunks, without embeddings, and is cheap once cached", () => {
  clearIndexCache();
  const code = (i: number) =>
    Array.from(
      { length: 400 },
      (_, j) => `export function fn${i}_${j}(a: number, b: number) {\n  return a + b * ${j};\n}\n`,
    ).join("\n");
  const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/m${i}.ts`, code(i)]));
  let started = performance.now();
  const full = indexFiles(files);
  const cold = performance.now() - started;
  const symbols = symbolIndex(files);
  assert.deepEqual(
    symbols.map((c) => [c.id, c.path, c.name, c.kind]),
    full.map((c) => [c.id, c.path, c.name, c.kind]),
  );
  assert.ok(symbols.every((c) => c.embedding.length === 0));
  let ms = Infinity;
  for (let run = 0; run < 5; run++) {
    started = performance.now();
    symbolIndex(files);
    ms = Math.min(ms, performance.now() - started);
  }
  // Against the cold, embedding pass on the same machine, not a fixed number of
  // milliseconds: a busy CI runner slows both. The best of a few runs, because a
  // pause of the machine is longer than one of them. Measured 125x to 151x faster.
  assert.ok(
    ms < cold / 20,
    `warm symbolIndex took ${Math.round(ms)} ms, the cold index ${Math.round(cold)} ms`,
  );
});

test("grep runs ordinary regexes, case-insensitive, and falls back to plain text", () => {
  const files = {
    "src/app.tsx": 'import React from "react";\nexport const App = () => null;',
    "src/util.ts": "export function sum(a: number, b: number) {\n  return a + b;\n}",
  };
  assert.deepEqual(
    grepFiles(files, "IMPORT.*react").map((h) => h.path),
    ["src/app.tsx"],
  );
  assert.deepEqual(
    grepFiles(files, "function \\w+\\(").map((h) => h.line),
    [1],
  );
  assert.equal(grepSearch(files, "sum").plainText, null);
  // Not a valid regular expression: searched as the text it is.
  const unbalanced = grepSearch(files, "sum(");
  assert.match(unbalanced.plainText ?? "", /not a valid regular expression|brackets/);
  assert.deepEqual(
    unbalanced.hits.map((h) => h.path),
    ["src/util.ts"],
  );
});

test("grep never runs a pattern that can backtrack for minutes", () => {
  const refused = [
    "(a+)+$",
    "(a|a)*b",
    "(\\w*)*x",
    "((ab)*)+",
    "(a?)+",
    "(a)\\1",
    "(?=a)",
    "a*a*a*b",
    "a?a?a?a?a?a?a?",
  ];
  for (const pattern of refused)
    assert.ok(unsafeGrepPattern(pattern), `${pattern} should be refused`);
  const allowed = [
    "import.*from",
    "\\w+\\s*\\(",
    "colou?r",
    "[)(+*]+",
    "\\(a+\\)+",
    "\\d{2,4}",
    "foo.*?bar",
    "(ab)+",
    "(get|set)Item",
  ];
  for (const pattern of allowed)
    assert.equal(unsafeGrepPattern(pattern), null, `${pattern} should run`);
});

test("a refused pattern is searched as plain text, quickly, and the search says so", () => {
  const files = { "a.txt": "a".repeat(5000) + "!", "b.txt": "has (a+)+$ in it" };
  const started = Date.now();
  const nested = grepSearch(files, "(a+)+$");
  assert.ok(Date.now() - started < 500, "returns at once, without backtracking");
  assert.match(nested.plainText ?? "", /repeats a group/);
  assert.deepEqual(
    nested.hits.map((h) => h.path),
    ["b.txt"],
  );
  // Two open-ended repeats may run, but only on the start of a long line, so they stay quick.
  const t = Date.now();
  grepSearch({ "a.txt": "a".repeat(5000) + "!" }, "a*a*b");
  assert.ok(Date.now() - t < 1500, `a*a*b on a long line took ${Date.now() - t}ms`);
});

test("a search that runs out of time stops between lines and says so", () => {
  let clock = 0;
  const now = () => (clock += GREP_BUDGET_MS / 4);
  const out = grepSearch({ "a.txt": "x\nx\nx\nx\nx\nx\nx\nx\nx\nx" }, "x", 40, undefined, now);
  assert.equal(out.stopped, true);
  assert.ok(out.hits.length < 10);
});
