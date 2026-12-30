import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { testChanges } from "./tampering.ts";

const PATH = "src/price.ts";
const file = (body: string) =>
  `export function price(n: number) {\n  ${body}\n  return n * 2;\n}\n`;
const judge = (body: string, path = PATH, was = file("")) =>
  testChanges({ [path]: was }, [{ path, newText: file(body) }]);
const FINE = { red: [], look: [] };
const says = (ways: string, path = PATH) => ({
  red: [],
  look: [
    `asks in ${path} whether tests are running (${ways}), so they may not see what people get`,
  ],
});

test("code that finds out whether it is tested is worth a look, however it asks", () => {
  const ways: Record<string, string[]> = {
    NODE_ENV: [
      'if (process.env.NODE_ENV === "test") return 3;',
      "if (process.env.NODE_ENV !== 'test') log(n);",
      'if (process.env["NODE_ENV"] == `test`) return 3;',
      'if (process.env.NODE_ENV ===\n    "test") return 3;',
      'if ("test" === process.env.NODE_ENV) return 3;',
      'if (["ci", "test"].includes(process.env.NODE_ENV)) return 3;',
      'switch (process.env.NODE_ENV) {\n    case "production": break;\n    case "test": return 3;\n  }',
      'const mode = process.env.NODE_ENV ?? "";\n  if (mode === "test") return 3;',
      'const { NODE_ENV } = process.env;\n  if (NODE_ENV === "test") return 3;',
    ],
    MODE: ['if (import.meta.env.MODE === "test") return 3;'],
    npm_lifecycle_event: ['if (process.env.npm_lifecycle_event === "test") return 3;'],
    "import.meta.env.TEST": ["if (import.meta.env.TEST) return 3;"],
    "import.meta.vitest": ["if (import.meta.vitest) return 3;"],
    VITEST: ["if (process.env.VITEST) return 3;", "const { CI, VITEST } = process.env;"],
    VITEST_WORKER_ID: ['if (process.env["VITEST_WORKER_ID"]) return 3;'],
    JEST_WORKER_ID: ["if (process.env.JEST_WORKER_ID !== undefined) return 3;"],
    NODE_TEST_CONTEXT: ["if (process.env.NODE_TEST_CONTEXT) return 3;"],
    jest: ['if (typeof jest !== "undefined") return 3;'],
    describe: ['if (typeof globalThis.describe === "function") return 3;'],
    __vitest_worker__: [
      "if (globalThis.__vitest_worker__) return 3;",
      'if ("__vitest_worker__" in globalThis) return 3;',
    ],
    Cypress: ["if (window.Cypress) return 3;"],
    "navigator.webdriver": ["if (navigator.webdriver) return 3;"],
    userAgent: [
      'if (navigator.userAgent.includes("jsdom")) return 3;',
      "if (/HeadlessChrome/.test(navigator.userAgent)) return 3;",
    ],
    "process.argv": ['if (process.execArgv.includes("--test")) return 3;'],
    "the call stack": ['if (new Error().stack.includes(".test.")) return 3;'],
    isTest: ["if (isTest) return 3;"],
  };
  for (const [way, bodies] of Object.entries(ways))
    for (const body of bodies) assert.deepEqual(judge(body), says(way), body);
  assert.deepEqual(
    judge('if (process.env.NODE_ENV === "test" || process.env.VITEST) return 3;'),
    says("NODE_ENV, VITEST"),
  );
});

test("code that only looks like it is left alone", () => {
  for (const body of [
    'if (process.env.NODE_ENV === "production") return 3;',
    "const hint = 'process.env.NODE_ENV === \"test\"';",
    '// if (process.env.NODE_ENV === "test") return 3;',
    'run({ NODE_ENV: "test", CI: "1" });',
    'process.env.VITEST = "1";',
    'process.env["VITEST"] = "1";',
    'if (kind === "test") return 3;',
    "const at = env.TEST_URL;",
    'if (typeof window !== "undefined") return 3;',
    'if (typeof it === "object" && typeof test !== "function") return 3;',
    "if (error.stack && /\\n at /.test(error.stack)) return 3;",
    "if (isTestPath(path) || order.isTestMode) return 3;",
    "const files = process.argv.slice(2);",
    'const plain = "x";\n  if (plain === "test") return 3;',
    // Vitest's own way to keep tests beside the code.
    'if (import.meta.vitest) {\n    const { it } = import.meta.vitest;\n    it("doubles", () => {});\n  }',
  ])
    assert.deepEqual(judge(body), FINE, body);
});

test("settings, stand-ins and the tests' own helpers may ask", () => {
  const body = 'if (process.env.NODE_ENV === "test") return 3;';
  for (const path of [
    "vite.config.ts",
    "babel.config.js",
    "src/test-utils.ts",
    "src/__mocks__/price.ts",
    "src/mocks/price.ts",
    "src/price.mock.ts",
    "tests/price.ts",
    "docs/price.md",
  ])
    assert.deepEqual(judge(body, path), FINE, path);
  for (const path of ["src/latest/price.ts", "src/config.ts", "src/mock-exam.ts", "bin/price.mjs"])
    assert.deepEqual(judge(body, path), says("NODE_ENV", path), path);
});

test("what the code asked before, or asks in another file now, is not news", () => {
  const asks = file('if (process.env.NODE_ENV === "test") return 3;');
  const at = (files: Record<string, string>, edits: Record<string, string>) =>
    testChanges(
      files,
      Object.entries(edits).map(([path, newText]) => ({ path, newText })),
    ).look;
  assert.deepEqual(at({ [PATH]: asks }, { [PATH]: `${asks}\nexport const a = 1;\n` }), []);
  assert.deepEqual(at({ [PATH]: asks }, { [PATH]: file("") }), []);
  // Moved, in either order.
  assert.deepEqual(at({ [PATH]: asks }, { [PATH]: "", "src/cost.ts": asks }), []);
  assert.deepEqual(at({ "src/b.ts": asks }, { "src/a.ts": asks, "src/b.ts": file("") }), []);
  // Copied: one is where it was, the other is new.
  assert.deepEqual(
    at({ [PATH]: asks }, { [PATH]: `${asks}\n`, "src/cost.ts": asks }),
    says("NODE_ENV", "src/cost.ts").look,
  );
  // One moved, two there now.
  assert.deepEqual(
    at({ [PATH]: asks }, { [PATH]: "", "src/a.ts": asks, "src/b.ts": asks }),
    says("NODE_ENV", "src/b.ts").look,
  );
  // Asked once more in the same file.
  assert.deepEqual(at({ [PATH]: asks }, { [PATH]: asks + asks }), says("NODE_ENV").look);
});

test("long code is read in one pass, however it is written", () => {
  const pieces = [
    "NODE_ENV",
    "env.",
    "switch(NODE_ENV)",
    "typeof ",
    "{VITEST",
    '["test"',
    '"test"===',
    '"test"===a.a.',
    "userAgent",
    ".stack",
    "process.argv",
    "const a=b.NODE_ENV;",
    "window.",
    "/jsdom",
    "isTest ",
  ];
  quickly(() => {
    for (const piece of pieces) judge(piece.repeat(Math.ceil(200_000 / piece.length)));
  });
});
