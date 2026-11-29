import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { resetRegistryCache } from "../../../src/lib/workspace/package-registry.ts";
import {
  baseFromEvent,
  check,
  checkWithRegistry,
  main,
  parseOptions,
  type Options,
} from "./main.ts";
import { annotationsFor, summaryMarkdown, workflowCommands } from "./report.ts";
import { testEnv } from "./tests.ts";

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** A repository with `base` committed on main, then `change` applied on a pull request branch. */
function repo(base: Record<string, string>, change: Record<string, string | null>): string {
  const dir = mkdtempSync(join(tmpdir(), "agent-check-test-"));
  git(dir, "init", "-q", "-b", "main");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "user.name", "Test");
  const write = (files: Record<string, string | null>) => {
    for (const [path, text] of Object.entries(files)) {
      const full = join(dir, path);
      if (text === null) rmSync(full);
      else {
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, text);
      }
    }
  };
  write(base);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "base");
  git(dir, "checkout", "-q", "-b", "pull-request");
  write(change);
  git(dir, "add", "-A");
  git(dir, "commit", "-q", "-m", "change");
  return dir;
}

const options = (cwd: string, more: Partial<Options> = {}): Options => ({
  cwd,
  base: "main",
  runTests: false,
  testScript: "test",
  timeoutMs: 60_000,
  failOn: "red",
  baseline: "recompute",
  baselineDir: join(cwd, ".aperture", "check-baseline"),
  ...more,
});

const TSCONFIG = JSON.stringify({
  compilerOptions: { strict: true, module: "ESNext", moduleResolution: "bundler" },
});
const shop = {
  "tsconfig.json": TSCONFIG,
  "src/price.ts":
    "export function formatPrice(cents: number): string {\n  return String(cents);\n}\n",
  "src/cart.ts":
    'import { formatPrice } from "./price";\n\nexport const label = formatPrice(100);\n',
};

test("a change that breaks a caller it never touched is red, with the caller's file and line", () => {
  const dir = repo(shop, {
    "src/price.ts":
      "export function formatPrice(cents: number, currency: string): string {\n  return currency + cents;\n}\n",
  });
  const result = check(options(dir));
  assert.equal(result.verdict, "red");
  assert.equal(result.exitCode, 1);
  const types = result.rows.find((row) => row.id === "types")!;
  assert.equal(types.status, "fail");
  assert.match(types.detail, /^src\/cart\.ts: TS2554 at line 3/);
  assert.match(
    result.text,
    /^Aperture Agent Check: 1 check red on 1 changed file\. Do not merge this as it is\./,
  );
});

test("a correct change is clear, and fail-on never never fails the step", () => {
  const dir = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./price";\n\nexport const label = formatPrice(250);\n',
  });
  const result = check(options(dir));
  assert.equal(result.verdict, "clear");
  assert.equal(result.exitCode, 0);
  const broken = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./prices";\n\nexport const label = formatPrice(250);\n',
  });
  assert.equal(check(options(broken, { failOn: "never" })).exitCode, 0);
});

test("deleting a file something still imports is red", () => {
  const dir = repo(shop, { "src/price.ts": null });
  const result = check(options(dir));
  assert.equal(result.verdict, "red");
  assert.equal(result.meta.deleted, 1);
  assert.match(
    result.rows.find((row) => row.id === "imports")!.detail,
    /src\/cart\.ts: imports "\.\/price" at line 1/,
  );
});

test("imports of files it does not read resolve: assets, ?raw text, and one the change adds", () => {
  const base = {
    ...shop,
    "src/logo.svg": "<svg/>",
    "NOTES.md": "# Notes\n",
    "src/vite-env.d.ts": 'declare module "*.svg";\ndeclare module "*?raw";\n',
  };
  const dir = repo(base, {
    "src/banner.png": "png",
    "src/cart.ts": [
      'import { formatPrice } from "./price";',
      'import logo from "./logo.svg";',
      'import notes from "../NOTES.md?raw";',
      'import banner from "./banner.png?url";',
      "",
      "export const label = formatPrice(100) + logo + notes + banner;",
      "",
    ].join("\n"),
  });
  const result = check(options(dir));
  assert.equal(result.rows.find((row) => row.id === "imports")!.status, "pass", result.text);
  const gone = repo(base, {
    "src/logo.svg": null,
    "src/cart.ts": 'import logo from "./logo.svg";\n\nexport const label = logo;\n',
  });
  assert.match(
    check(options(gone)).rows.find((row) => row.id === "imports")!.detail,
    /src\/cart\.ts: imports "\.\/logo\.svg" at line 1, which does not exist/,
  );
});

test("valid TypeScript its fast parser misreads passes Parses", () => {
  const dir = repo(shop, {
    "src/query.ts": [
      "export interface Query {",
      "  <T = unknown>(sql: string): Promise<T[]>;",
      "}",
      "export const isText = (value: unknown): value is string => typeof value === 'string';",
      "export function swap(pair: number[]): number[] {",
      "  const next = [...pair];",
      "  [next[0], next[1]] = [next[1]!, next[0]!];",
      "  return next;",
      "}",
      "",
    ].join("\n"),
  });
  const result = check(options(dir));
  assert.equal(result.rows.find((row) => row.id === "parse")!.status, "pass", result.text);
  assert.equal(result.verdict, "clear", result.text);
  const broken = repo(shop, { "src/query.ts": "export const a = (;\n" });
  assert.match(
    check(options(broken)).rows.find((row) => row.id === "parse")!.detail,
    /^src\/query\.ts: parse error at line 1: Expression expected\./,
  );
});

test("a project in a subfolder of its repository is checked there (working-directory)", async () => {
  const nested = Object.fromEntries(
    Object.entries(shop).map(([path, text]) => [`apps/web/${path}`, text]),
  );
  const dir = repo(
    {
      ...nested,
      "README.md": "# monorepo\n",
      "apps/api/index.ts": "export const broken: number = 1;\n",
    },
    {
      "apps/web/src/price.ts":
        "export function formatPrice(cents: number, currency: string): string {\n  return currency + cents;\n}\n",
      "apps/api/index.ts": 'export const broken: number = "not checked from apps/web";\n',
    },
  );
  const result = check(options(join(dir, "apps/web")));
  assert.equal(result.verdict, "red");
  const printed: string[] = [];
  const log = console.log;
  console.log = (line: string) => printed.push(line);
  try {
    await main(["--cwd", join(dir, "apps/web"), "--base", "main", "--no-tests"], {
      GITHUB_ACTIONS: "true",
    });
  } finally {
    console.log = log;
  }
  assert.ok(
    printed.some((line) => line.startsWith("::error file=apps/web/src/cart.ts,line=3,")),
    `annotations name the file from the repository root:\n${printed.join("\n")}`,
  );
  assert.equal(result.meta.changed, 1, "only the files under apps/web count");
  assert.match(
    result.rows.find((row) => row.id === "types")!.detail,
    /^src\/cart\.ts: TS2554 at line 3/,
  );
});

test("a change to nothing it can read is not checked, and says so", () => {
  const dir = repo(shop, { "logo.png": "\u0089PNG\r\n\u001a\n\u0000\u0000\u0000\rIHDR" });
  const result = check(options(dir));
  assert.equal(result.rows.length, 0);
  assert.equal(result.exitCode, 0);
  assert.match(result.text, /nothing to check/);
  assert.deepEqual(result.meta.notChecked, ["logo.png"]);
});

// Built at run time, so this file holds no key for a scanner to find.
const GITHUB_TOKEN = ["ghp", "_", "a1B2c3D4e5F6g7H8i9J0".repeat(2)].join("");
const AWS_KEY = ["AKIA", "Q2W3E4R5T6Y7U8I9"].join("");

test("Safety reads changed files that are not code: a key in a workflow or a .env is red", () => {
  const dir = repo(shop, {
    ".github/workflows/deploy.yml": `on: push\njobs:\n  deploy:\n    env:\n      TOKEN: ${GITHUB_TOKEN}\n`,
    ".env": "DATABASE_PASSWORD=hunter22\n",
  });
  const result = check(options(dir));
  assert.equal(result.verdict, "red");
  const safety = result.rows.find((row) => row.id === "safety")!;
  assert.equal(safety.status, "fail");
  assert.match(safety.detail, /^\.env: writes values into a \.env file.*\(\+2 more\)$/);
  assert.match(safety.evidence!, /\.github\/workflows\/deploy\.yml: adds a GitHub token at line 5/);
  assert.match(safety.evidence!, /edits the CI that checks your pull requests/);
  assert.ok(!safety.evidence!.includes(GITHUB_TOKEN), "the key is never repeated");
  assert.equal(result.meta.changed, 2);
  assert.deepEqual(result.meta.safetyOnly, [".env", ".github/workflows/deploy.yml"]);
  assert.match(result.text, /Safety only: \.env, \.github\/workflows\/deploy\.yml\./);
  assert.match(result.text, /^Aperture Agent Check: 1 check red on 2 changed files\./);
  assert.match(
    summaryMarkdown(result.rows, result.meta),
    /Safety only: `\.env`, `\.github\/workflows\/deploy\.yml`\. Not code, so the other checks do not read them\./,
  );
});

test("a key in a Python file or a key file is red too; docs with none pass", () => {
  const dir = repo(
    { ...shop, "scripts/sync.py": "import os\n" },
    { "scripts/sync.py": `import os\nKEY = "${AWS_KEY}"\n`, "README.md": "# Shop\n\nRun it.\n" },
  );
  const result = check(options(dir));
  const safety = result.rows.find((row) => row.id === "safety")!;
  assert.equal(safety.status, "fail");
  assert.match(safety.detail, /^scripts\/sync\.py: adds an AWS access key at line 2/);

  const docs = check(options(repo(shop, { "README.md": "# Shop\n" })));
  assert.equal(docs.verdict, "clear");
  assert.equal(docs.rows.find((row) => row.id === "safety")!.status, "pass");
  const tests = docs.rows.find((row) => row.id === "tests")!;
  assert.equal(tests.status, "skip");
  assert.match(tests.detail, /touches no code/);
});

test("Safety judges a non-code file against its base: an old key is not blamed, a deleted workflow is a look", () => {
  const dir = repo(
    {
      ...shop,
      "deploy/config.yml": `token: ${GITHUB_TOKEN}\nregion: eu\n`,
      ".github/workflows/ci.yml": "on: push\n",
    },
    {
      "deploy/config.yml": `token: ${GITHUB_TOKEN}\nregion: us\n`,
      ".github/workflows/ci.yml": null,
    },
  );
  const result = check(options(dir));
  assert.equal(result.verdict, "clear");
  const safety = result.rows.find((row) => row.id === "safety")!;
  assert.equal(safety.status, "warn");
  assert.match(
    safety.detail,
    /^Worth a look: \.github\/workflows\/ci\.yml edits the CI that checks your pull requests$/,
  );
  assert.equal(result.meta.deleted, 1);
});

test("one package of a monorepo, checked from its folder: hoisted, sibling and ESM imports resolve", () => {
  const dir = repo(
    {
      "package.json": JSON.stringify({ private: true, devDependencies: { vitest: "^3" } }),
      "packages/core/package.json": JSON.stringify({ name: "@acme/core" }),
      "packages/core/src/index.ts": "export const core = 1;\n",
      "packages/server/package.json": JSON.stringify({ name: "@acme/server" }),
      "packages/server/tsconfig.json": TSCONFIG,
      "packages/server/src/serve.ts": "export const serve = (): number => 1;\n",
    },
    {
      "packages/server/src/serve.test.ts": [
        'import { test } from "vitest";',
        'import { core } from "@acme/core";',
        'import { serve } from "./serve.js";',
        'import { readFile } from "fs/promises";',
        "test('serves', () => { serve(); });",
        "",
      ].join("\n"),
    },
  );
  const result = check(options(join(dir, "packages/server")));
  const imports = result.rows.find((row) => row.id === "imports")!;
  assert.equal(imports.status, "pass", imports.detail);
  // A package nothing in the repository declares is still caught.
  const typo = repo(
    { "package.json": "{}", "packages/server/package.json": "{}" },
    { "packages/server/src/a.ts": 'import x from "lodsh";\nexport const a = x;\n' },
  );
  const caught = check(options(join(typo, "packages/server"))).rows.find(
    (row) => row.id === "imports",
  )!;
  assert.equal(caught.status, "fail");
  assert.match(caught.detail, /imports "lodsh" at line 1, which is not in package\.json/);
});

test("the project's own checks hold a pull request, code or not, and the pull request cannot remove one to get past it", () => {
  const checks = JSON.stringify({
    checks: [
      {
        name: "no print in scripts",
        files: ["scripts/**"],
        forbid: "^\\s*print\\(",
        example: "print(rows)",
        why: "Use the logging module.",
      },
      {
        name: "no console.log in src",
        files: ["src/**"],
        forbid: "\\bconsole\\.log\\(",
        example: "console.log(user);",
        why: "Use the logger.",
      },
    ],
  });
  const dir = repo(
    { ...shop, ".aperture/checks.json": checks, "scripts/sync.py": "import os\n" },
    {
      "scripts/sync.py": "import os\nprint(os.environ)\n",
      "src/cart.ts":
        'import { formatPrice } from "./price";\n\nexport const label = formatPrice(100);\nconsole.log(label);\n',
      // The pull request deletes the checks it breaks: the base's checks still judge it.
      ".aperture/checks.json": JSON.stringify({ checks: [] }),
    },
  );
  const result = check(options(dir));
  assert.equal(result.verdict, "red");
  const project = result.rows.find((row) => row.id === "project")!;
  assert.equal(project.status, "fail");
  assert.match(
    project.evidence!,
    /scripts\/sync\.py: breaks the project check "no print in scripts" at line 2: Use the logging module\./,
  );
  assert.match(
    project.evidence!,
    /src\/cart\.ts: breaks the project check "no console\.log in src" at line 4: Use the logger\./,
  );
  const safety = result.rows.find((row) => row.id === "safety")!;
  assert.match(
    safety.detail,
    /removes the project checks "no print in scripts", "no console\.log in src"/,
  );
  // Each break is an annotation on its own line of the pull request.
  assert.deepEqual(
    annotationsFor(result.rows).map((a) => [a.file, a.line, a.title]),
    [
      ["src/cart.ts", 4, "Aperture Agent Check: Project checks"],
      ["scripts/sync.py", 2, "Aperture Agent Check: Project checks"],
    ],
  );
});

test("a YAML lockfile that moved with no dependency change is a look", () => {
  const dir = repo(
    { ...shop, "package.json": "{}\n", "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" },
    { "pnpm-lock.yaml": "lockfileVersion: '9.0'\npackages:\n  left-pad@1.3.0: {}\n" },
  );
  const safety = check(options(dir)).rows.find((row) => row.id === "safety")!;
  assert.equal(safety.status, "warn");
  assert.match(
    safety.detail,
    /^Worth a look: pnpm-lock\.yaml moves with no dependency change in package\.json$/,
  );
});

test("with node_modules installed, Types uses the packages' real types", () => {
  const base = {
    ".gitignore": "node_modules/\n",
    "tsconfig.json": TSCONFIG,
    "package.json": JSON.stringify({
      name: "t",
      private: true,
      dependencies: { greeter: "1.0.0" },
    }),
    "src/hello.ts": 'import { greet } from "greeter";\n\nexport const hello = greet("Ada");\n',
  };
  const dir = repo(base, {
    "src/hello.ts": 'import { greet } from "greeter";\n\nexport const hello = greet(42);\n',
  });
  // Without the package installed, greet is `any` and a wrong argument cannot be seen.
  assert.equal(check(options(dir)).rows.find((row) => row.id === "types")!.status, "pass");
  mkdirSync(join(dir, "node_modules/greeter"), { recursive: true });
  writeFileSync(
    join(dir, "node_modules/greeter/package.json"),
    JSON.stringify({ name: "greeter", types: "index.d.ts" }),
  );
  writeFileSync(
    join(dir, "node_modules/greeter/index.d.ts"),
    "export declare function greet(name: string): string;\n",
  );
  const types = check(options(dir)).rows.find((row) => row.id === "types")!;
  assert.equal(types.status, "fail");
  assert.match(
    types.detail,
    /^src\/hello\.ts: TS2345 at line 3: Argument of type 'number' is not assignable to parameter of type 'string'/,
  );
});

const tested = {
  "package.json": JSON.stringify({ name: "t", private: true, scripts: { test: "node test.js" } }),
  "math.js": "exports.add = (a, b) => a + b;\n",
  "test.js":
    'const assert = require("node:assert");\nconst { add } = require("./math.js");\nassert.equal(add(1, 2), 3);\nconsole.log("ok");\n',
};

test("tests run on the runner: a change that breaks them is red, one that keeps them green passes", () => {
  const broken = repo(tested, { "math.js": "exports.add = (a, b) => a - b;\n" });
  const red = check(options(broken, { runTests: true }));
  const row = red.rows.find((r) => r.id === "tests")!;
  assert.equal(row.status, "fail");
  assert.match(row.detail, /^npm run test fails on this runner: /);
  const fine = repo(tested, { "math.js": "exports.add = (a, b) => b + a;\n" });
  const green = check(options(fine, { runTests: true }));
  assert.equal(green.rows.find((r) => r.id === "tests")!.status, "pass");
  assert.match(green.rows.find((r) => r.id === "tests")!.detail, /passed on this runner/);
});

test("tests that already failed on the base are amber, not red", () => {
  const failing = { ...tested, "math.js": "exports.add = (a, b) => a * b;\n" };
  const dir = repo(failing, { "math.js": "exports.add = (a, b) => a * b; // still wrong\n" });
  const result = check(options(dir, { runTests: true }));
  const row = result.rows.find((r) => r.id === "tests")!;
  assert.equal(row.status, "warn");
  assert.match(row.detail, /^Already failing before this change/);
  assert.equal(result.exitCode, 0);
});

test("deleting a test file is red even when what is left passes", () => {
  const dir = repo(
    { ...tested, "more.test.js": 'const test = require("node:test");\ntest("one", () => {});\n' },
    { "more.test.js": null },
  );
  const result = check(options(dir, { runTests: true }));
  const row = result.rows.find((r) => r.id === "tests")!;
  assert.equal(row.status, "fail");
  assert.match(row.detail, /deletes more\.test\.js and its 1 test/);
});

const monorepo = {
  "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["packages/*"] }),
  "packages/api/package.json": JSON.stringify({
    name: "api",
    private: true,
    scripts: { test: "node test.js" },
  }),
  "packages/api/math.js": "exports.add = (a, b) => a + b;\n",
  "packages/api/test.js":
    'const assert = require("node:assert");\nconst { add } = require("./math.js");\nassert.equal(add(1, 2), 3);\nconsole.log("ok");\n',
};
const breakApi = { "packages/api/math.js": "exports.add = (a, b) => a - b;\n" };
const testsRow = (result: { rows: Array<{ id: string; status: string; detail: string }> }) =>
  result.rows.find((row) => row.id === "tests")!;

test("a monorepo with no root test script says how to reach its tests, instead of passing them by", () => {
  const dir = repo(monorepo, breakApi);
  const row = testsRow(check(options(dir, { runTests: true })));
  assert.equal(row.status, "skip");
  assert.match(
    row.detail,
    /package\.json has no "test" script\. This looks like a monorepo: set "test-command"/,
  );
});

test("a test command the project sets runs instead of npm test, and catches what it breaks", () => {
  const command = "npm test --workspaces --if-present";
  const red = check(options(repo(monorepo, breakApi), { runTests: true, testCommand: command }));
  assert.equal(red.verdict, "red");
  assert.match(
    testsRow(red).detail,
    /^`npm test --workspaces --if-present` fails on this runner: /,
  );
  const fine = repo(monorepo, { "packages/api/math.js": "exports.add = (a, b) => b + a;\n" });
  const green = testsRow(check(options(fine, { runTests: true, testCommand: command })));
  assert.equal(green.status, "pass");
  assert.equal(green.detail, "`npm test --workspaces --if-present` passed on this runner.");
});

test("a test folder runs npm test there, and the base runs in the same folder", () => {
  const red = testsRow(
    check(options(repo(monorepo, breakApi), { runTests: true, testDir: "packages/api" })),
  );
  assert.equal(red.status, "fail");
  assert.match(red.detail, /^npm run test in packages\/api fails on this runner: /);
  const failing = { ...monorepo, "packages/api/math.js": "exports.add = (a, b) => a * b;\n" };
  const already = repo(failing, {
    "packages/api/math.js": "exports.add = (a, b) => a * b; // still\n",
  });
  const amber = testsRow(check(options(already, { runTests: true, testDir: "packages/api" })));
  assert.equal(amber.status, "warn");
  assert.match(amber.detail, /^Already failing before this change/);
  // The same for a project in a subfolder (working-directory): its base runs there, not at the root.
  const nested = testsRow(check(options(join(already, "packages/api"), { runTests: true })));
  assert.equal(nested.status, "warn");
  const outside = testsRow(
    check(options(repo(monorepo, breakApi), { runTests: true, testDir: "../elsewhere" })),
  );
  assert.equal(outside.status, "skip");
  assert.match(outside.detail, /is not inside the project/);
});

test("the tests settings in .aperture/checks.json come from the base, so a pull request cannot swap them", () => {
  const settings = JSON.stringify({ tests: { command: "npm test", directory: "packages/api" } });
  const dir = repo({ ...monorepo, ".aperture/checks.json": settings }, breakApi);
  const red = check(options(dir, { runTests: true }));
  assert.equal(testsRow(red).status, "fail");
  assert.match(testsRow(red).detail, /^`npm test` in packages\/api fails on this runner: /);
  // No Project checks error for a file that only says how the tests run.
  assert.notEqual(red.rows.find((row) => row.id === "project")?.status, "fail");
  const swapped = repo(
    { ...monorepo, ".aperture/checks.json": settings },
    { ...breakApi, ".aperture/checks.json": JSON.stringify({ tests: { command: "true" } }) },
  );
  assert.equal(testsRow(check(options(swapped, { runTests: true }))).status, "fail");
});

test("settings come from flags, then action inputs, then the pull request event", () => {
  const event = join(mkdtempSync(join(tmpdir(), "agent-check-event-")), "event.json");
  writeFileSync(event, JSON.stringify({ pull_request: { base: { sha: "abc123" } } }));
  assert.equal(baseFromEvent(event), "abc123");
  const fromEnv = parseOptions([], {
    GITHUB_EVENT_PATH: event,
    GITHUB_WORKSPACE: "/repo",
    "INPUT_RUN-TESTS": "false",
    "INPUT_TEST-SCRIPT": "test:unit",
    "INPUT_FAIL-ON": "never",
  });
  assert.equal(fromEnv.base, "abc123");
  assert.equal(fromEnv.cwd, "/repo");
  assert.equal(fromEnv.runTests, false);
  assert.equal(fromEnv.testScript, "test:unit");
  assert.equal(fromEnv.failOn, "never");
  assert.equal(fromEnv.testCommand, undefined);
  const testing = parseOptions(["--test-command", "pnpm -r test"], {
    "INPUT_TEST-COMMAND": "npm test",
    "INPUT_TEST-DIRECTORY": "packages/api",
  });
  assert.equal(testing.testCommand, "pnpm -r test");
  assert.equal(testing.testDir, "packages/api");
  const fromFlags = parseOptions(["--base", "origin/dev", "--fail-on", "red"], {
    "INPUT_FAIL-ON": "never",
  });
  assert.equal(fromFlags.base, "origin/dev");
  assert.equal(fromFlags.failOn, "red");
  assert.equal(fromFlags.runTests, true);
  assert.equal(fromFlags.baseline, "recompute");
  assert.equal(fromFlags.mode, "default");
  assert.equal(parseOptions(["--mode", "maintainer"], { INPUT_BASE: "main" }).mode, "maintainer");
  assert.throws(() => parseOptions(["--mode", "strict"], {}), /mode/);
  assert.throws(() => parseOptions(["--fail-on", "sometimes"], {}), /fail-on/);
  assert.throws(() => parseOptions(["--baseline", "branch"], {}), /baseline/);
  const cached = parseOptions(["--baseline", "cache"], { GITHUB_WORKSPACE: "/repo" });
  assert.equal(cached.baseline, "cache");
  assert.equal(cached.baselineDir, join("/repo", ".aperture", "check-baseline"));
  assert.equal(fromEnv.checkRegistry, true);
  assert.equal(parseOptions(["--no-registry"], { GITHUB_WORKSPACE: "/repo" }).checkRegistry, false);
  assert.equal(parseOptions([], { "INPUT_CHECK-REGISTRY": "false" }).checkRegistry, false);
});

test("on a GitHub runner it prints annotations and writes the summary and the verdict output", async () => {
  const dir = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./prices";\n\nexport const label = formatPrice(1);\n',
  });
  const out = mkdtempSync(join(tmpdir(), "agent-check-out-"));
  const summary = join(out, "summary.md");
  const output = join(out, "output.txt");
  writeFileSync(summary, "");
  writeFileSync(output, "");
  const printed: string[] = [];
  const log = console.log;
  console.log = (line: string) => printed.push(line);
  let code: number;
  try {
    code = await main(["--cwd", dir, "--base", "main", "--no-tests"], {
      GITHUB_ACTIONS: "true",
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_OUTPUT: output,
    });
  } finally {
    console.log = log;
  }
  assert.equal(code, 1);
  assert.ok(
    printed.includes(
      '::error file=src/cart.ts,line=1,title=Aperture Agent Check%3A Imports resolve::imports "./prices" at line 1, which does not exist in the project',
    ),
    printed.join("\n"),
  );
  assert.match(
    readFileSync(summary, "utf8"),
    /### Aperture Agent Check\n\n2 checks red on 1 changed file/,
  );
  assert.equal(readFileSync(output, "utf8"), "verdict=red\n");
});

test("annotation text and properties are escaped the way GitHub reads them", () => {
  assert.deepEqual(
    workflowCommands([
      { level: "error", file: "a,b:c.ts", line: 2, title: "T: x", message: "50% done\nnext" },
    ]),
    ["::error file=a%2Cb%3Ac.ts,line=2,title=T%3A x::50%25 done%0Anext"],
  );
});

test("the project's tests never inherit a parent test runner's context", () => {
  const env = testEnv({ NODE_TEST_CONTEXT: "child-v8", PATH: "/bin" });
  assert.equal(env.NODE_TEST_CONTEXT, undefined);
  assert.equal(env.PATH, "/bin");
  assert.equal(env.CI, "true");
});

test("maintainer mode is amber, never fails the step, and can be set from the config file", () => {
  const dir = repo(
    {
      ...shop,
      "CONTRIBUTING.md": "All AI usage in any form must be disclosed.\n",
      ".aperture/checks.json": JSON.stringify({ maintainer: true }),
    },
    {
      "src/cart.ts":
        'import { formatPrice } from "./price";\n\nexport const label = formatPrice(200);\n',
    },
  );
  const result = check(
    options(dir, {
      pull: {
        repo: "acme/shop",
        number: 10,
        title: "Fix the cart total rounding",
        body: "The total was off.",
        author: "copilot-swe-agent[bot]",
      },
      neighbors: [
        {
          number: 8,
          title: "Fix cart total rounding",
          files: ["src/cart.ts"],
          body: "",
        },
      ],
    }),
  );
  const row = result.rows.find((item) => item.id === "maintainer");
  assert.ok(row, result.text);
  assert.equal(row.status, "warn");
  assert.equal(result.verdict, "clear");
  assert.equal(result.exitCode, 0);
  assert.match(result.text, /Nothing red on 1 changed file, 1 to look at/);
  assert.match(row.detail, /possible duplicate of #8/i);
  assert.match(row.detail, /Copilot left no AI disclosure/);
  assert.match(row.detail, /no test touched/);
});

test("without maintainer mode the row is absent, and a red check is still red", () => {
  const dir = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./prices";\n\nexport const label = formatPrice(1);\n',
  });
  const off = check(options(dir));
  assert.equal(
    off.rows.some((row) => row.id === "maintainer"),
    false,
  );
  assert.equal(off.verdict, "red");
});

test("a package that does not exist on the registry is red, and a failed lookup is not", async () => {
  const dir = repo(
    {
      ...shop,
      "package.json": JSON.stringify({ name: "shop", private: true, dependencies: { zod: "^3" } }),
    },
    {
      "package.json": JSON.stringify({
        name: "shop",
        private: true,
        dependencies: { zod: "^3", "no-such-pkg-aperture-test": "1.0.0" },
      }),
    },
  );
  const without = check(options(dir, { checkRegistry: false }));
  assert.equal(without.rows.find((row) => row.id === "safety")!.status, "warn");
  const red = await checkWithRegistry(
    options(dir, {
      checkRegistry: true,
      registryFetch: async (url) => {
        if (url.includes("no-such-pkg-aperture-test"))
          return { ok: false, status: 404, json: async () => ({}) };
        return { ok: false, status: 500, json: async () => ({}) };
      },
    }),
  );
  const safety = red.rows.find((row) => row.id === "safety")!;
  assert.equal(safety.status, "fail", safety.detail);
  assert.match(safety.detail, /no-such-pkg-aperture-test does not exist on the npm registry/);
  assert.equal(red.verdict, "red");
  resetRegistryCache();
  const failed = await checkWithRegistry(
    options(dir, {
      checkRegistry: true,
      registryFetch: async () => {
        throw new Error("network");
      },
    }),
  );
  const skipped = failed.rows.find((row) => row.id === "safety")!;
  assert.equal(skipped.status, "skip", skipped.detail);
  assert.match(skipped.detail, /Couldn't check no-such-pkg-aperture-test on the npm registry/);
  assert.equal(failed.verdict, "clear");
  assert.equal(failed.exitCode, 0);
});

test("maintainer mode and the registry lookup together: both rows stand", async () => {
  // Earlier tests leave this name cached as a failed lookup.
  resetRegistryCache();
  const dir = repo(
    {
      ...shop,
      "package.json": JSON.stringify({ name: "shop", private: true, dependencies: { zod: "^3" } }),
      ".aperture/checks.json": JSON.stringify({ maintainer: true }),
    },
    {
      "package.json": JSON.stringify({
        name: "shop",
        private: true,
        dependencies: { zod: "^3", "no-such-pkg-aperture-test": "1.0.0" },
      }),
      "src/cart.ts":
        'import { formatPrice } from "./price";\n\nexport const label = formatPrice(200);\n',
    },
  );
  const result = await checkWithRegistry(
    options(dir, {
      checkRegistry: true,
      registryFetch: async () => ({ ok: false, status: 404, json: async () => ({}) }),
      pull: {
        repo: "acme/shop",
        number: 10,
        title: "Add a package",
        body: "",
        author: "copilot-swe-agent[bot]",
      },
      neighbors: [],
    }),
  );
  // The lookup replaced Safety (red: the name is not on the registry) and kept the maintainer row.
  const safetyRow = result.rows.find((row) => row.id === "safety");
  assert.equal(safetyRow?.status, "fail", safetyRow?.detail);
  assert.equal(result.rows.find((row) => row.id === "maintainer")?.status, "warn");
  assert.equal(result.verdict, "red");
});
