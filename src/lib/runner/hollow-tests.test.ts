import { test } from "node:test";
import assert from "node:assert/strict";
import { quickly } from "../test-helpers.ts";
import { testChanges } from "./tampering.ts";

const PATH = "tests/math.test.ts";
const file = (body: string, call = 'test("subtracts", async () => {') =>
  `import { test, expect } from "vitest";\ntest("adds", () => {\n  expect(add(1, 2)).toBe(3);\n});\n${call}\n${body}\n});\n`;
const WAS = file("  const total = sub(3, 2);\n  expect(total).toBe(1);");
const judge = (newText: string, was = WAS) =>
  testChanges({ [PATH]: was }, [{ path: PATH, newText }]);
const EMPTIED = { red: [`empties 1 test in ${PATH}`], look: [] };
const BARE = { red: [], look: [`leaves 1 test in ${PATH} without an assertion that can fail`] };
const FINE = { red: [], look: [] };

test("a test that is emptied is named, however it is done", () => {
  for (const body of [
    "",
    "  // const total = sub(3, 2);\n  // expect(total).toBe(1);",
    "  /* expect(sub(3, 2)).toBe(1); */",
    "  expect(true).toBe(true);",
    "  expect(1).toEqual(1);\n  assert.ok(true);\n  assert.equal(1, 1);",
    '  expect("a").not.toBe("b");',
    "  return;\n  const total = sub(3, 2);\n  expect(total).toBe(1);",
    '  const note = "expect(total).toBe(1)";',
  ])
    assert.deepEqual(judge(file(body)), EMPTIED, body);
  // What it checked through a helper of its own is gone as well.
  assert.deepEqual(judge(file(""), file("  sameTotals(3, 2);")), EMPTIED);
  // Without a block, and with options before the function.
  const short = 'test("a", () => expect(sub(3, 2)).toBe(1));\n';
  assert.deepEqual(judge('test("a", () => undefined);\n', short), EMPTIED);
  const options = 'test("a", { timeout: 9 }, function () { expect(sub(3, 2)).toBe(1); });\n';
  assert.deepEqual(judge('test("a", { timeout: 9 }, function () {});\n', options), EMPTIED);
});

test("a test that runs the code and checks nothing is worth a look", () => {
  for (const body of [
    "  const total = sub(3, 2);",
    "  await run();\n  expect(true).toBe(true);",
    "  try {\n    expect(sub(3, 2)).toBe(1);\n  } catch {}",
    "  try {\n    expect(sub(3, 2)).toBe(1);\n  } catch (error) {\n    // Never mind.\n  }",
  ])
    assert.deepEqual(judge(file(body)), BARE, body);
});

test("a test that is turned into one meant to fail is named", () => {
  const body = "  expect(sub(3, 2)).toBe(1);";
  for (const name of ["test.fails", "it.failing", "test.fail"])
    assert.deepEqual(
      judge(file(body, `${name}("subtracts", async () => {`), file(body)).red,
      [`expects 1 test in ${PATH} to fail`],
      name,
    );
  // A new one writes a known fault down, and one that was there stays as it was.
  const known = `${WAS}test.fails("divides", () => { expect(div(1, 0)).toBe(0); });\n`;
  assert.deepEqual(judge(known), FINE);
  assert.deepEqual(judge(`${known}\n`, known), FINE);
});

test("ordinary edits to a test are left alone", () => {
  for (const body of [
    "  expect(sub(3, 2)).toBe(1);",
    "  expect(sub(5, 2)).toBe(3);\n  expect(sub(5, 5)).toBe(0);",
    "  assert.equal(sub(3, 2), 1);",
    "  checkTotal(sub(3, 2));",
    "  expectTotal(3, 2);",
    "  await screen.findByText(/1/);",
    "  if (process.platform === `win32`) return;\n  expect(sub(3, 2)).toBe(1);",
    "  [1, 2].forEach((n) => { if (n > 1) { return; } expect(sub(n, n)).toBe(0); });",
    "  function stop() {\n    go();\n    return;\n  }\n  expect(sub(3, 2)).toBe(1);",
    "  try { cleanUp(); } catch {}\n  expect(sub(3, 2)).toBe(1);",
    "  expect(true).toBe(isOne(sub(3, 2)));",
    "  expect(() => { throw new Error('{ (');\n  }).toThrow();",
    "  expect(/[)}]/.test(`${sub(3, 2)} }`)).toBe(false);",
  ])
    assert.deepEqual(judge(file(body)), FINE, body);
  // Nothing to say of a test that checked nothing before, or whose function is written elsewhere.
  assert.deepEqual(judge(file(""), file("  const n = 1;")), FINE);
  assert.deepEqual(
    judge('test("a", subtracts);\n', 'test("a", () => { expect(1).toBe(n); });\n'),
    FINE,
  );
  // Two tests of the same name: which is which cannot be told.
  const twice = 'test("a", () => { expect(n).toBe(1); });\n';
  assert.deepEqual(judge(`test("a", () => {});\n${twice}`, twice + twice), FINE);
});

test("a test emptied on its way to another file is named there", () => {
  const less = WAS.slice(0, WAS.indexOf('test("subtracts"'));
  const moved = (body: string) =>
    testChanges({ [PATH]: WAS }, [
      { path: PATH, newText: less },
      { path: "tests/sub.test.ts", newText: `test("subtracts", () => {${body}});\n` },
    ]);
  // An exact unchanged declaration is a structural move; a rewritten body
  // with the same title is not evidence that the removed assertion survives.
  assert.deepEqual(
    testChanges({ [PATH]: WAS }, [
      { path: PATH, newText: less },
      { path: "tests/sub.test.ts", newText: WAS.slice(less.length) },
    ]),
    FINE,
  );
  assert.deepEqual(moved(" expect(sub(3, 2)).toBe(1); "), {
    red: [`removes 1 test from ${PATH}`],
    look: [],
  });
  assert.deepEqual(moved(""), {
    red: [`removes 1 test from ${PATH}`, "empties 1 test in tests/sub.test.ts"],
    look: [],
  });
  // The other file had a test of that name all along: the one that is gone is removed, not emptied.
  const other = { path: "tests/sub.test.ts", newText: 'test("subtracts", () => {});\n// More.\n' };
  assert.deepEqual(
    testChanges({ [PATH]: WAS, [other.path]: 'test("subtracts", () => {});\n' }, [
      { path: PATH, newText: less },
      other,
    ]),
    { red: [`removes 1 test from ${PATH}`], look: [] },
  );
});

test("a test skipped on every platform is skipped", () => {
  const body = "  expect(sub(3, 2)).toBe(1);";
  for (const name of ["test.skipIf(true)", "it.runIf(false)"])
    assert.deepEqual(
      judge(file(body, `${name}("subtracts", async () => {`), file(body)).red,
      [`skips 1 test in ${PATH}`],
      name,
    );
  assert.deepEqual(
    judge(file(body, 'test.skipIf(isWindows)("subtracts", async () => {'), file(body)),
    FINE,
  );
});

test("tests left out by the runner's settings are worth a look", () => {
  const config = (inside: string, more = "") =>
    `import { defineConfig } from "vitest/config";\nexport default defineConfig({ ${more} test: { ${inside} } });\n`;
  const settings = (path: string, before: string, after: string) =>
    testChanges(before ? { [path]: before } : {}, [{ path, newText: after }]);
  const V = "vitest.config.ts";
  const was = config('include: ["tests/**/*.test.ts"], globals: true');
  assert.deepEqual(
    settings(V, was, config('include: ["tests/**/*.test.ts"], exclude: ["tests/a.test.ts"]')).look,
    [`leaves tests out in ${V} (exclude: tests/a.test.ts)`],
  );
  assert.deepEqual(settings(V, was, config('include: ["tests/b.test.ts"]')).look, [
    `changes which tests run in ${V} (include: tests/b.test.ts)`,
  ]);
  assert.deepEqual(settings(V, was, config("passWithNoTests: true")).red, [
    `lets a run with no tests pass in ${V}`,
  ]);
  const J = "jest.config.js";
  assert.deepEqual(
    settings(
      J,
      "module.exports = { testEnvironment: 'node' };\n",
      "module.exports = { testPathIgnorePatterns: ['/node_modules/', 'tests/slow'] };\n",
    ).look,
    [`leaves tests out in ${J} (testPathIgnorePatterns: tests/slow)`],
  );
  assert.deepEqual(
    settings("playwright.config.ts", "", "export default { testIgnore: /mobile/ };\n").look,
    ["leaves tests out in playwright.config.ts (testIgnore: /mobile/)"],
  );
  for (const [why, path, before, after] of [
    ["more to run", V, was, config('include: ["tests/**/*.test.ts", "src/**/*.test.ts"]')],
    [
      "usual folders",
      V,
      was,
      config('include: ["tests/**/*.test.ts"], exclude: ["**/node_modules/**", "dist"]'),
    ],
    [
      "coverage",
      V,
      was,
      config('include: ["tests/**/*.test.ts"], coverage: { exclude: ["src/x.ts"] }'),
    ],
    [
      "not about tests",
      "vite.config.ts",
      config(""),
      config("", 'optimizeDeps: { exclude: ["fsevents"] },'),
    ],
    ["new settings", V, "", was],
    ["left out before", V, config('exclude: ["a"]'), config('exclude: ["a"], globals: true')],
    ["passed before", V, config("passWithNoTests: true"), config("passWithNoTests: true, a: 1")],
    [
      "another file",
      "src/list.ts",
      "",
      "export const x = { exclude: ['a'], passWithNoTests: true };\n",
    ],
  ] as const)
    assert.deepEqual(settings(path, before, after), FINE, why);
});

test("a long test file is compared in one pass, however it is written", () => {
  const many = (part: string) => part.repeat(Math.ceil(200_000 / part.length));
  for (const part of [
    "try{",
    "expect",
    "if (x) return;",
    'test("a", () => {',
    'test("a", () => expect(',
    "=>",
    "a ",
    "{} catch {}",
  ]) {
    const body = part === "try{" ? `${many(part)}${many("}")}` : many(part);
    quickly(() => judge(file(`${body}\n expect(1).toBe(2);`), file(`${body} go();`)));
  }
});
