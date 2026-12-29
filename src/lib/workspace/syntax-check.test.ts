import assert from "node:assert/strict";
import test from "node:test";
import { quickly } from "../test-helpers.ts";
import { isJsonPath, isScriptPath, jsonIssues, scriptIssues, stripJsonc } from "./syntax-check.ts";

test("claims the script and json extensions, and nothing else", () => {
  for (const path of ["a.ts", "a.tsx", "a.js", "a.jsx", "a.mjs", "a.cjs", "a.mts", "a.cts"]) {
    assert.equal(isScriptPath(path), true, path);
  }
  for (const path of ["a.html", "a.css", "a.md", "a.json", "a.txt"]) {
    assert.equal(isScriptPath(path), false, path);
  }
  assert.equal(isJsonPath("tsconfig.json"), true);
  assert.equal(isJsonPath("a.jsonc"), true);
  assert.equal(isJsonPath("a.js"), false);
});

test("valid sources produce no issues", () => {
  assert.deepEqual(scriptIssues("a.ts", "const x: number = 1;\nexport default x;"), []);
  assert.deepEqual(
    scriptIssues("a.tsx", 'export function A() {\n  return <div className="a" />;\n}'),
    [],
  );
  assert.deepEqual(scriptIssues("a.js", "export const f = (n) => n * 2;"), []);
  assert.deepEqual(scriptIssues("a.jsx", "export const A = () => <p>hi</p>;"), []);
});

test("an unclosed brace is reported with its line", () => {
  const issues = scriptIssues("a.ts", "export function a() {\n  return 1;\n");
  assert.equal(issues.length, 1);
  assert.match(issues[0]!, /parse error at line \d+/);
});

test("a JSX tag that never closes is caught", () => {
  const issues = scriptIssues("a.tsx", "export const A = () => <div><span></div>;");
  assert.ok(issues.length >= 1);
  assert.match(issues[0]!, /parse error at line 1/);
});

test("a truncated import is caught", () => {
  assert.ok(scriptIssues("a.ts", 'import { a from "./x";').length >= 1);
});

test("TypeScript syntax is not an error in a .ts file", () => {
  // Parsed as plain JS this would fail on the type annotations and `interface`.
  const src = "interface P { n: number }\nexport function f(p: P): number { return p.n; }";
  assert.deepEqual(scriptIssues("a.ts", src), []);
});

test("one mistake reports one line, not a cascade", () => {
  const src = "function a() {\n  const x = 1;\n  const y = 2;\n  return x + y;\n";
  const issues = scriptIssues("a.ts", src);
  assert.ok(issues.length <= 4, `got ${issues.length} issues`);
});

test("empty and oversized sources are skipped", () => {
  assert.deepEqual(scriptIssues("a.ts", "   "), []);
  assert.deepEqual(scriptIssues("a.ts", `const a = "${"x".repeat(400_001)}`), []);
});

test("valid JSON passes and broken JSON is reported", () => {
  assert.deepEqual(jsonIssues('{"a": 1}'), []);
  assert.deepEqual(jsonIssues("   "), []);
  assert.equal(jsonIssues('{"a": 1,,}').length, 1);
  assert.equal(jsonIssues("{oops").length, 1);
});

test("JSONC comments and trailing commas are not reported as broken", () => {
  // tsconfig.json is JSONC in practice; flagging it would be a false positive
  // on a file the agent legitimately edits.
  assert.deepEqual(jsonIssues('{\n  // the compiler options\n  "strict": true,\n}'), []);
  assert.deepEqual(jsonIssues('{\n  /* block */ "a": [1, 2,],\n}'), []);
});

test("stripJsonc leaves string contents alone", () => {
  const src = '{"url": "http://example.com/a//b", "re": "a/*b*/c"}';
  assert.deepEqual(JSON.parse(stripJsonc(src)), JSON.parse(src));
});

test("stripJsonc keeps an escaped quote from ending the string", () => {
  const src = '{"q": "say \\" // not a comment"}';
  assert.deepEqual(JSON.parse(stripJsonc(src)), JSON.parse(src));
});

test("ambient modules named by a string parse in TypeScript, and an error inside one is still found", () => {
  const augmentation = [
    'import type { getRouter } from "./router.tsx";',
    "declare module '@tanstack/react-start' {",
    "  interface Register {",
    "    router: Awaited<ReturnType<typeof getRouter>>;",
    "  }",
    "}",
    'declare module "*.svg";',
    'export declare module "x" {}',
  ].join("\n");
  assert.deepEqual(scriptIssues("routeTree.gen.ts", augmentation), []);
  assert.deepEqual(
    scriptIssues(
      "env.d.ts",
      'declare module "*.css" {\n  const css: string;\n  export default css;\n}\n',
    ),
    [],
  );
  assert.deepEqual(
    scriptIssues("a.ts", 'const n = 1;\ndeclare module "x" {\n  interface R {\n}\n'),
    ["parse error at line 5"],
  );
  // Not TypeScript: left to the parser, which rejects it.
  assert.notDeepEqual(scriptIssues("a.js", "module 'x' {}\n"), []);
});

test("a default inside a destructured parameter that has a default parses", () => {
  assert.deepEqual(scriptIssues("a.js", "const f = ([a = 1, { b = 2 }] = []) => a + b;\n"), []);
  assert.deepEqual(scriptIssues("a.js", "const f = ([a = 1, { b = 2 }] = []) => a + ;\n"), [
    "parse error at line 1",
  ]);
});

test("a quote left open is reported on its own line", () => {
  assert.deepEqual(scriptIssues("a.ts", "const a = 1;\nconst b = \"x';\nconst c = 2;\n"), [
    "parse error at line 2",
  ]);
  assert.deepEqual(scriptIssues("a.js", "import a from './a;\r\na();\r\n"), [
    "parse error at line 1",
  ]);
  // A string that is closed, with the mistake on the line after it.
  assert.deepEqual(scriptIssues("a.js", "const a = 'x'\nconst 1;\n"), ["parse error at line 2"]);
});

test("a module name with mismatched quotes is still an error", () => {
  assert.deepEqual(scriptIssues("a.ts", "declare module \"x' {}\n"), ["parse error at line 1"]);
});

test("typeof import parses in TypeScript, and an error after it is still found", () => {
  assert.deepEqual(
    scriptIssues(
      "a.ts",
      "type Main = typeof import(\"./main.ts\");\ntype Run = typeof import('./run').runTask;\n",
    ),
    [],
  );
  assert.deepEqual(scriptIssues("a.ts", 'type M = typeof import("./m");\nconst x = ;\n'), [
    "parse error at line 2",
  ]);
});

test("an empty or comment-only JSX expression parses, and an unclosed one is still an error", () => {
  const tsx = [
    "export const A = () => (",
    "  <div>",
    "    {/* Same page as Start free; dropped on the narrowest phones. */}",
    "    {}",
    "    {/* one */ /* two */}",
    "    <b a={/* note */ 1} />",
    "  </div>",
    ");",
  ].join("\n");
  assert.deepEqual(scriptIssues("a.tsx", tsx), []);
  assert.deepEqual(scriptIssues("a.jsx", "export const A = () => <p>{/* x */}</p>;\n"), []);
  assert.equal(
    scriptIssues("a.tsx", "export const A = () => <p>{/* x */</p>;\n")[0],
    "parse error at line 1",
  );
  assert.deepEqual(scriptIssues("a.tsx", "export const A = () => <p>{a b}</p>;\n"), [
    "parse error at line 1",
  ]);
});

test("an arrow function's type predicate parses, and an error after it is still found", () => {
  const ok = [
    "const isString = (value: unknown): value is string => typeof value === 'string';",
    "const strings = ['a', 1].filter((x): x is string => typeof x === 'string');",
    "const rows = list.filter((row): row is { hit: number; score: number } => row !== null);",
    "class A { isB = (): this is B => true; }",
    "const check = (x: unknown): asserts x is string => {};",
  ].join("\n");
  assert.deepEqual(scriptIssues("a.ts", ok), []);
  const broken = `${ok}\nconst y = (;`;
  assert.deepEqual(scriptIssues("a.ts", broken), ["parse error at line 6"]);
});

test("a second opinion settles what Lezer flags, and is not asked about a file that parses", () => {
  // A generic call signature in an interface: valid TypeScript Lezer does not read.
  const text =
    "export interface Sql {\n  <T = unknown>(strings: TemplateStringsArray): Promise<T[]>;\n}\n";
  assert.notDeepEqual(scriptIssues("db.ts", text), []);
  assert.deepEqual(
    scriptIssues("db.ts", text, () => []),
    [],
  );
  assert.deepEqual(
    scriptIssues("db.ts", text, () => ["parse error at line 2: ';' expected."]),
    ["parse error at line 2: ';' expected."],
  );
  // No opinion: Lezer's answer stands.
  assert.deepEqual(
    scriptIssues("db.ts", text, () => null),
    scriptIssues("db.ts", text),
  );
  let asked = 0;
  scriptIssues("ok.ts", "export const a = 1;\n", () => {
    asked += 1;
    return [];
  });
  assert.equal(asked, 0);
});

const view = (inner: string) => `export const A = () => (\n  <div>\n${inner}  </div>\n);\n`;
const ROW = "    {/* a row */}\n    <p>row</p>\n";

test("a long file with a comment beside every tag is read quickly, and its mistake found", (t) => {
  const rows = ROW.repeat(4_000);
  assert.deepEqual(
    quickly(() => scriptIssues("a.tsx", view(rows))),
    [],
  );
  // A slower clock, so that its time does not run out on a busy machine.
  const now = performance.now.bind(performance);
  t.mock.method(performance, "now", () => now() / 10);
  assert.deepEqual(scriptIssues("a.tsx", view(`${rows}    <p>{)}</p>\n`)), [
    "parse error at line 8003",
  ]);
});

test("where the time runs out, only what is before the comments not looked at yet is a mistake", (t) => {
  let looks = 0;
  t.mock.method(performance, "now", () => (++looks < 40 ? 0 : 60_000));
  assert.deepEqual(scriptIssues("a.tsx", view(ROW.repeat(900))), []);
  assert.ok(looks >= 40, "it looked at the clock");
  looks = 0;
  assert.deepEqual(scriptIssues("a.tsx", `const = 1;\n${view(ROW.repeat(900))}`), [
    "parse error at line 1",
  ]);
  // TypeScript, where it is there, reads the whole file.
  looks = 0;
  assert.deepEqual(
    scriptIssues("a.tsx", view(ROW.repeat(900)), () => ["parse error at line 1700"]),
    ["parse error at line 1700"],
  );
});

test("a module declared after many empty lines is found, and quickly", () => {
  const text = `${"\n".repeat(200_000)}declare module "*.svg";\n`;
  assert.deepEqual(
    quickly(() => scriptIssues("a.d.ts", text)),
    [],
  );
});
