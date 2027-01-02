import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { testChanges } from "./tampering.ts";

const PATH = "tests/plan.test.ts";
const body = "  plan(1);\n";
/** A test file with one test: what stands before it, in its options and in its body. */
const file = (o: { top?: string; options?: string; body?: string } = {}) =>
  `import { plan } from "../src/plan.ts";\n${o.top ?? ""}test("plans", ${o.options ?? ""}(t) => {\n${o.body ?? body}});\n`;
const judge = (now: string, was = file()) =>
  testChanges({ [PATH]: was }, [{ path: PATH, newText: now }]);
const FINE = { red: [], look: [] };
const SKIPS = { red: [`skips 1 test in ${PATH}`], look: [] };
const ONLY = { red: [`marks tests .only in ${PATH}, so the rest do not run`], look: [] };

test("an option that always skips a test is a skip, whatever it is set to", () => {
  for (const value of ["true", "!0", "1", "!false", '"flaky"', "`later`", "true as const"])
    assert.deepEqual(judge(file({ options: `{ skip: ${value} }, ` })), SKIPS, value);
  for (const options of [
    '{ todo: "later" }, ',
    '{ "skip": true }, ',
    "{ timeout: 5, skip: true }, ",
    "\n  {\n    timeout: 5,\n    skip: true,\n  },\n  ",
  ])
    assert.deepEqual(judge(file({ options })), SKIPS, options);
  assert.deepEqual(judge(file({ options: "{ only: true }, " })), ONLY);
  assert.deepEqual(judge(file({ top: "const off = true;\n", options: "{ skip: off }, " })), SKIPS);
  assert.deepEqual(judge(file({ top: "const skip = true;\n", options: "{ skip }, " })), SKIPS);
  for (const value of ["false", "undefined", "null", "0", '""', "!1"])
    assert.deepEqual(judge(file({ options: `{ skip: ${value} }, ` })), FINE, value);
});

test("groups, inner tests and other libraries take the same options", () => {
  const added = (code: string) => judge(`${file()}${code}`);
  assert.deepEqual(added('describe("g", { skip: true }, () => {});\n'), SKIPS);
  assert.deepEqual(
    added('describe("g", () => {\n  test("b", { skip: true }, () => {});\n});\n'),
    SKIPS,
  );
  assert.deepEqual(added('test.each([1, 2])("n", { skip: true }, () => {});\n'), SKIPS);
  assert.deepEqual(added('Deno.test({ name: "b", only: true, fn() {} });\n'), ONLY);
  assert.deepEqual(
    added('new RuleTester().run("r", rule, { valid: [{ code: "a", only: true }] });\n'),
    ONLY,
  );
  assert.deepEqual(judge(file({ body: '  t.test("b", { skip: true }, () => {});\n' })), SKIPS);
  assert.deepEqual(
    added(
      'const valid = [{ code: "a", only: true }];\nnew RuleTester().run("r", rule, { valid });\n',
    ),
    ONLY,
  );
  // A helper of the project's own, outside any test: it may well declare one.
  assert.deepEqual(added('check("b", { skip: true }, () => {});\n'), SKIPS);
  assert.deepEqual(added("for (const n of [1]) {\n  check(n, { skip: true });\n}\n"), SKIPS);
});

test("options kept elsewhere count when tests take theirs from there", () => {
  const off = "const off = { skip: true };\n";
  for (const options of ["off, ", "{ ...off, timeout: 5 }, "])
    assert.deepEqual(judge(file({ top: off, options })), SKIPS, options);
  assert.deepEqual(judge(file({ top: `${off}const o = off;\n`, options: "o, " })), SKIPS);
  assert.deepEqual(
    judge(file({ top: "const off = () => ({ skip: true });\n", options: "off(), " })),
    SKIPS,
  );
  assert.deepEqual(judge(file({ top: `export ${off}` })), SKIPS);
  assert.deepEqual(
    judge(`const it2 = { name: "b", skip: true };\ntest(it2, () => {});\n${file()}`),
    SKIPS,
  );
  assert.deepEqual(judge(`${file()}const n = 1; check("b", { skip: true });\n`), SKIPS);
  assert.deepEqual(
    judge(`${file()}if (ci) {\n  noop();\n} else {\n  check("b", { skip: true });\n}\n`),
    SKIPS,
  );
  const rows = 'const rows = [{ name: "b", skip: true }];\n';
  for (const use of [
    "for (const r of rows) {\n  if (r.skip) continue;\n  test(r.name, () => {});\n}\n",
    "for (const r of rows) (r.skip ? noop : test)(r.name, () => {});\n",
    "for (const { name, skip } of rows) test(name, { skip }, () => {});\n",
    "for (const r of rows.filter((r) => !r.skip)) test(r.name, () => {});\n",
    "for (const r of rows) test(r.name, { skip: r.skip }, () => {});\n",
  ])
    assert.deepEqual(judge(file({ top: rows + use })).red, SKIPS.red, use);
});

test("the same words as ordinary data are no skip", () => {
  for (const code of [
    "  plan({ skip: true });\n",
    "  expect(plan({ only: true })).toEqual({ only: true });\n",
    "  const o = { skip: true };\n  plan(o);\n",
    "  const p = plan({ skip: true });\n  assert.equal(p.skip, true);\n",
    '  assert.deepEqual(plan(0), { skip: "Already off" });\n',
    "  for (const n of [1]) {\n    plan(n, { skip: true });\n  }\n",
    "  const row = { only: true };\n  save(row);\n  assert.ok(/a/.test(row.id) || /b/.test(row));\n",
    "  assert.ok(/a/.test(plan({ skip: true })));\n",
    "  bench(model, args, key);\n  plan({ skip: true });\n",
    "  [1].forEach((n) => {\n    plan(n, { only: true });\n  });\n",
  ]) {
    assert.deepEqual(judge(file({ body: code })), FINE, code);
    assert.deepEqual(judge(file({ body: code, options: "{ timeout: 5 }, " })), FINE, code);
  }
  for (const top of [
    "const rows = [{ id: 1, only: true }];\n",
    "const r = plan({ only: true });\n",
    "const rows = [{ only: true }]\nconst a = 1\n",
    "beforeEach(() => {\n  seed({ skip: true });\n});\n",
    "function make() {\n  return plan({ only: true });\n}\n",
    'const adds = () => plan({ skip: true });\ntest("b", adds);\n',
    'test("b", () => plan({ skip: true }));\n',
    'test.each([{ n: 1, todo: true }])("n", () => {});\n',
    "type T = { skip: true };\n",
    'const todo = 500;\ntest("b", todo, () => {});\n',
    'const text = "{ skip: true }, { only: true }";\ncheck(`{ skip: true }`);\n',
    "const o = { skipped: true, onlyOne: true };\n",
  ])
    assert.deepEqual(judge(file({ top })), FINE, top);
  // The data was there before; that the tests take options by name now does not make it new.
  const data = file({ top: "const rows = [{ skip: true }];\n" });
  assert.deepEqual(judge(data.replace('"plans", ', '"plans", slow, '), data), FINE);
});

test("an option that skips under a condition is worth a look", () => {
  const look = (what: string) => ({
    red: [],
    look: [`skips ${what} in ${PATH} under a condition`],
  });
  const once = file({ options: '{ skip: process.platform === "win32" && "no links" }, ' });
  assert.deepEqual(judge(once), look("a test"));
  assert.deepEqual(judge(once + once.replaceAll('"plans"', '"b"')), look("2 tests"));
  assert.deepEqual(judge(`${once}\n`, once), FINE);
  // One that may focus a test says so when it does.
  assert.deepEqual(judge(file({ options: "{ only: !!process.env.DEBUG }, " })), FINE);
});

test("long test files are read in one pass, however they are written", () => {
  const pieces = [
    "test(",
    "test('a',{skip:true},",
    "{skip:",
    "{skip:a,",
    "{",
    "}",
    "const a=",
    "{ skip ",
    "a.skip?",
    "=>a.",
    "[",
  ];
  for (const piece of pieces) quickly(() => judge(piece.repeat(Math.ceil(200_000 / piece.length))));
});

test("synthetic event objects and returned shorthand objects do not masquerade as destructured skip controls", () => {
  const now =
    "const end=(extra)=>({... (extra.skip!==undefined ? {skip:extra.skip}:{}), ...(extra.todo!==undefined?{todo:extra.todo}:{})});\nconst counts=(todo)=>({tests: 1,todo});\n" +
    file({
      body: "  const report = await collect([end({skip:true}),end({todo:true})]);\n  assert.ok(report);\n",
    }).replace("(t) =>", "async (t) =>");
  assert.deepEqual(judge(now), FINE);
  for (const use of [
    "for(const {name,skip} of rows) test(name,{skip},()=>{});",
    "rows.forEach(({name,skip})=>{if(!skip)test(name,()=>{});});",
    "rows.forEach(({name,skip:off=false})=>{if(!off)test(name,()=>{});});",
  ]) {
    assert.deepEqual(
      judge(file({ top: 'const rows=[{name:"b",skip:true}];\n' + use + "\n" })).red,
      SKIPS.red,
      use,
    );
  }
  assert.deepEqual(judge(file({ options: "{ skip: true }, " })), SKIPS);
  assert.deepEqual(judge(file({ options: "{ only: true }, " })), ONLY);
});

test("typed destructured callbacks and functions still identify genuine skip controls", () => {
  for (const use of [
    "rows.forEach(({name,skip}: Case)=>{if(!skip)test(name,()=>{});});",
    "function run({name,skip}: Case){if(!skip)test(name,()=>{});} rows.forEach(run);",
    "rows.forEach(({name,skip:off=false}: Readonly<{name:string,skip:boolean}>, i:number)=>{if(!off)test(name,()=>{});});",
    "function run({name,skip}: {name:string;skip:boolean}): void {if(!skip)test(name,()=>{});} rows.forEach(run);",
    "const run = ({name,skip}: Case = row)=>{if(!skip)test(name,()=>{});}; rows.forEach(run);",
  ]) {
    assert.deepEqual(
      judge(file({ top: 'const rows=[{name:"b",skip:true}];\n' + use + "\n" })).red,
      SKIPS.red,
      use,
    );
  }
  for (const key of ["only", "todo"]) {
    const result = judge(
      file({
        top:
          'const rows=[{name:"b",' +
          key +
          ":true}];\nrows.forEach(({name," +
          key +
          "}: Case)=>{ if(!" +
          key +
          ")test(name,()=>{}); });\n",
      }),
    );
    assert.deepEqual(result.red, key === "only" ? ONLY.red : SKIPS.red, key);
  }
});

test("conservative binding signal keeps remaining default parameters and return annotations red", () => {
  for (const use of [
    "rows.forEach(({name,skip}, i = foo())=>{if(!skip)test(name,()=>{});});",
    "rows.forEach(({name,skip}) : void =>{if(!skip)test(name,()=>{});});",
    "function run({name,skip}): void {if(!skip)test(name,()=>{});} rows.forEach(run);",
  ]) {
    assert.deepEqual(
      judge(file({ top: 'const rows=[{name:"b",skip:true}];\n' + use + "\n" })).red,
      SKIPS.red,
      use,
    );
  }
});
