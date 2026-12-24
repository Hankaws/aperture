import assert from "node:assert/strict";
import test from "node:test";
import {
  INDEX_CACHE_BYTES,
  clearIndexCache,
  filesAbout,
  GREP_BUDGET_MS,
  grepFiles,
  grepSearch,
  indexCacheStats,
  indexFiles,
  semanticSearch,
  showHits,
  symbolIndex,
  unsafeGrepPattern,
} from "./search.ts";

const search = (files: Record<string, string>, question: string, limit?: number, lines?: number) =>
  semanticSearch(indexFiles(files), question, limit, lines);
const paths = (files: Record<string, string>, question: string) =>
  search(files, question).map((hit) => hit.path);

test("a rare term outranks a common one (BM25 needs its IDF weight)", () => {
  // Regression: the IDF factor was missing, so a word on every chunk scored
  // exactly like one found in a single place, and each document here tied.
  clearIndexCache();
  const files: Record<string, string> = {
    "rare.md": "# Notes\n\nzygomorphic handler\n",
    "common.md": "# Notes\n\nhandler handler\n",
  };
  for (let i = 0; i < 20; i++) files[`filler${i}.md`] = `# Notes ${i}\n\nhandler for case ${i}\n`;
  assert.equal(paths(files, "zygomorphic handler")[0], "rare.md");
});

test("a file is shown once, at its best place, so the others are seen too", () => {
  clearIndexCache();
  const many = Array.from(
    { length: 6 },
    (_, i) => `export function sync${i}() {\n  return syncWorkspace(${i});\n}\n\n// ${i}\n`,
  ).join("\n");
  const files = {
    "src/big.ts": many,
    "src/other.ts": "export function syncWorkspace(n) {\n  return n;\n}\n",
  };
  assert.deepEqual(paths(files, "sync workspace").sort(), ["src/big.ts", "src/other.ts"]);
});

test("an inflected question still finds the code", () => {
  clearIndexCache();
  const files = {
    "src/secrets.ts":
      "/** Strip saved passwords. */\nexport function redactPasswords(text) {\n  return text.replace(/password=\\S+/g, '');\n}\n",
    "src/ui.ts":
      "export function renderButton(label) {\n  return `<button>${label}</button>`;\n}\n",
  };
  assert.equal(paths(files, "where do we remove the saved password")[0], "src/secrets.ts");
});

const filler = (name: string, count: number) =>
  Array.from({ length: count }, (_, i) => `  ${name}Step(${i}, total);\n`).join("");

test("the whole of a file counts: far down, outside a function, and in the comment above one", () => {
  // Only the first 4,000 characters of a file and the insides of its functions used to be read.
  clearIndexCache();
  const files = {
    "src/a.ts": `export function first() {\n${filler("alpha", 300)}}\n\nregister("thermostat", { unit: "celsius" });\n`,
    "src/b.ts": `export function second() {\n${filler("beta", 300)}}\n\n/** Rounds a price to the nearest nickel. */\nexport function tidy(n) {\n  return Math.round(n * 20) / 20;\n}\n`,
  };
  const [thermostat] = search(files, "thermostat celsius");
  assert.equal(thermostat?.path, "src/a.ts");
  assert.match(thermostat.excerpt.text, /register\("thermostat"/);
  const [nickel] = search(files, "round a price to a nickel");
  assert.deepEqual([nickel?.path, nickel?.name], ["src/b.ts", "tidy"]);
  assert.match(nickel!.excerpt.text, /nearest nickel[\s\S]*Math\.round/);
});

test("the lines shown are the ones about the question, and say where they are", () => {
  clearIndexCache();
  const source = `export function run() {\n${filler("alpha", 40)}  restoreDraft(savedDraft);\n${filler("beta", 15)}}\n`;
  const [hit] = search({ "src/run.ts": source }, "restore the draft", 1, 9);
  const { startLine, endLine, text } = hit!.excerpt;
  assert.equal(endLine - startLine, 8);
  assert.deepEqual(text.split("\n"), source.split("\n").slice(startLine - 1, endLine));
  assert.equal(text.split("\n")[4]?.trim(), "restoreDraft(savedDraft);");
  assert.equal(showHits([hit!]), `# src/run.ts  run  L${startLine}-L${endLine}\n${text}`);
});

test("a line of data or generated code is cut, not sent whole", () => {
  clearIndexCache();
  const [hit] = search(
    { "src/data.ts": `export const rows = "${"thermostat ".repeat(9_000)}";\n` },
    "thermostat",
  );
  assert.ok(hit!.excerpt.text.length < 300, `${hit!.excerpt.text.length} characters shown`);
});

test("a function asked for by its exact name comes first", () => {
  clearIndexCache();
  const files: Record<string, string> = {
    "src/drafts/keep.ts": "export function saveDraftNow(d) {\n  return d;\n}\n",
  };
  // Its callers say the name more often than the file that has it.
  for (let i = 0; i < 5; i++)
    files[`src/save-draft/now-${i}.ts`] = "// save draft now\nsaveDraftNow(1);\nsaveDraftNow(2);\n";
  assert.equal(paths(files, "saveDraftNow")[0], "src/drafts/keep.ts");
  assert.equal(paths(files, "who calls saveDraftNow and why")[0], "src/drafts/keep.ts");
});

test("code comes before its tests and notes, unless the question is about tests", () => {
  clearIndexCache();
  const body = "export function refundOrder(order) {\n  return refund(order);\n}\n";
  const files = {
    "docs/refunds.md": "# Refund an order\n\nHow to refund an order: refund the order.\n",
    "src/orders.test.ts": `import "./orders";\n${body}${body}`,
    "src/orders.ts": body,
  };
  assert.equal(paths(files, "refund an order")[0], "src/orders.ts");
  assert.equal(paths(files, "tests for refund an order")[0], "src/orders.test.ts");
});

test("files a tool wrote are not searched", () => {
  clearIndexCache();
  const files = {
    "package-lock.json": '{ "thermostat": 1 }',
    "web/yarn.lock": "thermostat@1:",
    "public/app.min.js": "var thermostat=1",
    "src/a.ts": "const thermostat = 1;",
  };
  assert.deepEqual(paths(files, "thermostat"), ["src/a.ts"]);
});

test("a question in another language finds the comment written in it", () => {
  clearIndexCache();
  const files = {
    "src/a.ts": "// เก็บเวลาเป็น UTC แล้วแปลงตอนแสดงผล\nexport const a = 1;\n",
    "src/b.ts": "// Überträge für die Rechnung\nexport const b = 1;\n",
    "src/c.ts": "// データベースの接続を再利用する\nexport const c = 1;\n",
  };
  assert.deepEqual(paths(files, "เวลาแสดงผล"), ["src/a.ts"]);
  assert.deepEqual(paths(files, "Rechnung Überträge"), ["src/b.ts"]);
  assert.deepEqual(paths(files, "データベース 接続"), ["src/c.ts"]);
});

test("nothing is found for words the project does not have, or for no words", () => {
  clearIndexCache();
  const files = { "src/a.ts": "export const a = 1;\n", "src/empty.ts": "" };
  assert.deepEqual(search(files, "thermostat"), []);
  assert.deepEqual(search(files, "where is the"), []);
  assert.deepEqual(search({}, "thermostat"), []);
  assert.deepEqual(filesAbout(indexFiles(files), "empty"), ["src/empty.ts"]);
});

test("a warm index ranks exactly like a cold one", () => {
  const files = {
    "a.ts": "export function alpha() {\n  return beta();\n}\n",
    "b.ts": "export function beta() {\n  return 1;\n}\n",
  };
  clearIndexCache();
  const cold = search(files, "alpha beta");
  assert.deepEqual(search(files, "alpha beta"), cold);
  assert.equal(cold.length, 2);
});

test("an edited file is read again, not served stale", () => {
  clearIndexCache();
  const names = (source: string) => {
    const files = { "a.ts": source };
    return [
      symbolIndex(files).map((it) => it.name),
      search(files, "alpha gamma").map((h) => h.name),
    ];
  };
  assert.deepEqual(names("export function alpha() {\n  return 1;\n}\n"), [["alpha"], ["alpha"]]);
  assert.deepEqual(names("export function gamma() {\n  return 2;\n}\n"), [["gamma"], ["gamma"]]);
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

test("the editor's names are cheap, and nearly free once cached", () => {
  clearIndexCache();
  const code = (i: number) =>
    Array.from(
      { length: 400 },
      (_, j) => `export function fn${i}_${j}(a: number, b: number) {\n  return a + b * ${j};\n}\n`,
    ).join("\n");
  const files = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`src/m${i}.ts`, code(i)]));
  let started = performance.now();
  indexFiles(files);
  const cold = performance.now() - started;
  const symbols = symbolIndex(files);
  assert.equal(symbols.length, 16_000);
  assert.deepEqual(symbols[0], { path: "src/m0.ts", name: "fn0_0", kind: "function" });
  let ms = Infinity;
  for (let run = 0; run < 5; run++) {
    started = performance.now();
    symbolIndex(files);
    ms = Math.min(ms, performance.now() - started);
  }
  // Against reading the same files for search on the same machine, not a fixed number of
  // milliseconds: a busy CI runner slows both. The best of a few runs, because a pause of the
  // machine is longer than one of them. Measured 100x to 400x faster.
  assert.ok(
    ms < cold / 10,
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
