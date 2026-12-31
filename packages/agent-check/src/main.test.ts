import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { resetRegistryCache } from "../../../src/lib/workspace/package-registry.ts";
import {
  baseFromEvent,
  check,
  checkWithRegistry,
  main,
  parseOptions,
  pendingComment,
  type Options,
} from "./main.ts";
import { annotationsFor, commentMarkdown, summaryMarkdown, workflowCommands } from "./report.ts";
import { testEnv } from "./tests.ts";
import { LOAD_LIMITS } from "./project.ts";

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
  // The comment on the pull request draws what changed (both files, red, as Safety named them),
  // and so does the run's summary page.
  const comment = commentMarkdown(result.rows, result.meta, { repo: "acme/shop", number: 7 }, null);
  for (const page of [comment, summaryMarkdown(result.rows, result.meta)]) {
    assert.match(page, /<details open><summary>What changed: 2 files, 2 red<\/summary>/);
    // A name, or in the comment a link to its change.
    assert.match(page, /^- \*\*\.\/\*\* 🔴 (?:\.env|\[\.env\]\([^)]+\)) \(new \+1\)$/m);
    assert.match(
      page,
      /^- \*\*\.github\/workflows\/\*\* 🔴 (?:deploy\.yml|\[deploy\.yml\]\([^)]+\)) \(new \+5\)$/m,
    );
  }
  // In the comment each file opens its change on the pull request, at the line Safety named.
  const anchor = createHash("sha256").update(".github/workflows/deploy.yml").digest("hex");
  assert.ok(
    comment.includes(`🔴 [deploy.yml](https://github.com/acme/shop/pull/7/files#diff-${anchor}R5)`),
    comment,
  );
  // Under the table, above the links.
  assert.ok(comment.indexOf("| Safety |") < comment.indexOf("What changed"));
  assert.ok(comment.indexOf("What changed") < comment.indexOf("[See this result]"));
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

test("a repository over the read limit is checked from the package the change is in; a change outside one package is not checked", () => {
  // grafana, langfuse: too many files to read in all, but a pull request is mostly in one package.
  // Smaller limits stand in for LOAD_LIMITS, so the repository stays small.
  const loadLimits = { files: 40, totalBytes: LOAD_LIMITS.totalBytes };
  const big: Record<string, string> = {};
  for (let i = 0; i <= loadLimits.files; i++) big[`docs/data/${i}.json`] = "{}\n";
  const base = {
    ...big,
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({ name: "root", private: true, workspaces: ["packages/*"] }),
    "packages/app/package.json": JSON.stringify({ name: "app", private: true }),
    "packages/app/tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true },
      include: ["src"],
    }),
    "packages/app/src/total.ts": "export const total = (a: number, b: number): number => a + b;\n",
  };
  const broken = {
    "packages/app/src/total.ts":
      "export const total = (a: number, b: number): number => `${a}${b}`;\n",
  };
  const scoped = check(options(repo(base, broken), { loadLimits }));
  assert.equal(scoped.verdict, "red");
  const types = scoped.rows.find((row) => row.id === "types")!;
  assert.equal(types.status, "fail");
  assert.match(types.detail, /^src\/total\.ts: TS2322 at line 1/);
  assert.equal(scoped.meta.scope, "packages/app");
  assert.match(
    scoped.text,
    /Checked from packages\/app\/, the package this change is in\. The project has 4\d files to read .*the limit is 40 files and 200 MB\. Files outside it were not read\./,
  );
  // A change that also reaches the root (a workflow, a lockfile) would go half unread: not checked.
  const wide = check(options(repo(base, { ...broken, "README.md": "# root\n" }), { loadLimits }));
  assert.equal(wide.rows.length, 0);
  assert.match(wide.text, /^Aperture Agent Check: not checked\. The project has/);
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

/** Files written under `dir`, for packages that are installed, never committed. */
function install(dir: string, files: Record<string, string>) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
}

test("a Vite project's tsconfig that only points at others is read through to tsconfig.app.json", () => {
  // What `npm create vite` makes: tsconfig.json lists no files and points at tsconfig.app.json,
  // which brings in vite/client. Read alone, it left import.meta.env unknown and red.
  const base = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({
      name: "t",
      private: true,
      devDependencies: { vite: "7.0.0" },
    }),
    "tsconfig.json": JSON.stringify({
      files: [],
      references: [{ path: "./tsconfig.app.json" }, { path: "./tsconfig.node.json" }],
    }),
    "tsconfig.app.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        module: "esnext",
        moduleResolution: "bundler",
        types: ["vite/client"],
      },
      include: ["src"],
    }),
    "tsconfig.node.json": JSON.stringify({
      compilerOptions: { strict: true, module: "nodenext", types: [] },
      include: ["vite.config.ts"],
    }),
    "src/api.ts": "export const api = 1;\n",
  };
  const dir = repo(base, {
    "src/api.ts": "export const api: string = import.meta.env.VITE_API;\n",
  });
  install(dir, {
    "node_modules/vite/package.json": JSON.stringify({
      name: "vite",
      exports: { "./client": { types: "./client.d.ts" } },
    }),
    "node_modules/vite/client.d.ts":
      "interface ImportMetaEnv {\n  readonly [key: string]: string;\n}\ninterface ImportMeta {\n  readonly env: ImportMetaEnv;\n}\n",
  });
  assert.equal(check(options(dir)).rows.find((row) => row.id === "types")!.status, "pass");
  writeFileSync(join(dir, "src/api.ts"), "export const api: number = import.meta.env.VITE_API;\n");
  git(dir, "commit", "-q", "-am", "wrong");
  const types = check(options(dir)).rows.find((row) => row.id === "types")!;
  assert.equal(types.status, "fail");
  assert.match(types.detail, /^src\/api\.ts: TS2322 at line 1/);
});

test("a project on TypeScript 6 is checked with 6.0, whose DOM library makes NodeListOf iterable", () => {
  // akina-admin-dashboard: on TypeScript 6.0.3, which passes this; checked with the bundled 5.9 it
  // went red, since 5.9 keeps that iterator in DOM.Iterable and the project lists only DOM.
  const files = (typescript: string) => ({
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({ name: "t", private: true, devDependencies: { typescript } }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "es2022", lib: ["ES2022", "DOM"], types: [] },
      include: ["src"],
    }),
    "src/list.ts": "export const count = 0;\n",
  });
  const change = {
    "src/list.ts":
      'export function hide(): void {\n  for (const el of document.querySelectorAll("div")) el.remove();\n}\n',
  };
  const six = check(options(repo(files("^6.0.3"), change))).rows.find((row) => row.id === "types")!;
  assert.equal(six.status, "pass", six.detail);
  assert.match(
    six.detail,
    /Checked with TypeScript 6\.0\.3, as this project is on TypeScript 6\.$/,
  );
  const five = check(options(repo(files("^5.9.3"), change))).rows.find(
    (row) => row.id === "types",
  )!;
  assert.equal(five.status, "fail");
  assert.match(five.detail, /^src\/list\.ts: TS2488 at line 2/);
  assert.doesNotMatch(five.detail, /Checked with TypeScript/);
});

test("a monorepo package is checked with its own tsconfig and its own node_modules", () => {
  // The root is loose; the package is strict, and its dependency sits in its own node_modules,
  // as pnpm installs a workspace. Checked with the root's settings and the root's packages, a
  // wrong argument was missed and the package's strictness did not apply.
  const base = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({ name: "root", private: true }),
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: false, types: [] } }),
    "packages/web/package.json": JSON.stringify({
      name: "web",
      dependencies: { greeter: "1.0.0" },
    }),
    "packages/web/tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, module: "esnext", moduleResolution: "bundler", types: [] },
      include: ["src"],
    }),
    "packages/web/src/app.ts":
      'import { greet } from "greeter";\n\nexport const hi = greet("Ada");\n',
  };
  const dir = repo(base, {
    "packages/web/src/app.ts": 'import { greet } from "greeter";\n\nexport const hi = greet(42);\n',
  });
  install(dir, {
    "node_modules/.modules.yaml": "",
    "packages/web/node_modules/greeter/package.json": JSON.stringify({
      name: "greeter",
      types: "index.d.ts",
    }),
    "packages/web/node_modules/greeter/index.d.ts":
      "export declare function greet(name: string): string;\n",
  });
  const wrong = check(options(dir)).rows.find((row) => row.id === "types")!;
  assert.equal(wrong.status, "fail");
  assert.match(wrong.detail, /^packages\/web\/src\/app\.ts: TS2345 at line 3/);
  // The package's strict setting applies to its files: an untyped parameter is red there.
  writeFileSync(
    join(dir, "packages/web/src/app.ts"),
    'import { greet } from "greeter";\n\nexport const hi = greet("Ada");\nexport function twice(n) {\n  return n * 2;\n}\n',
  );
  git(dir, "commit", "-q", "-am", "untyped");
  const strict = check(options(dir)).rows.find((row) => row.id === "types")!;
  assert.equal(strict.status, "fail");
  assert.match(strict.detail, /TS7006 at line 4/);
});

test("a monorepo package nobody installed is checked loosely, not red for its packages' types", () => {
  // The root is installed; backend/ declares its own packages and they are not. Checked strictly
  // without them, every callback handed to the server framework was an implicit any.
  const base = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({
      name: "root",
      private: true,
      devDependencies: { tool: "1.0.0" },
    }),
    "backend/package.json": JSON.stringify({ name: "backend", dependencies: { fastify: "5.0.0" } }),
    "backend/tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, module: "nodenext", moduleResolution: "nodenext" },
      include: ["src"],
    }),
    "backend/src/index.ts": "export const ready = true;\n",
  };
  const dir = repo(base, {
    "backend/src/index.ts":
      'import Fastify from "fastify";\n\nconst app = Fastify();\napp.get("/", (request) => request.url);\n',
  });
  install(dir, {
    "node_modules/tool/package.json": JSON.stringify({ name: "tool" }),
  });
  assert.equal(check(options(dir)).rows.find((row) => row.id === "types")!.status, "pass");
});

test("an uninstalled React Native package knows __DEV__; a typo of it, or __DEV__ elsewhere, is still red", () => {
  // birdgo: mobile/ declares react-native and nobody installed it. React Native's own types
  // declare __DEV__, so without them every use of it was "cannot find name".
  const base = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({
      name: "root",
      private: true,
      devDependencies: { tool: "1.0.0" },
    }),
    "mobile/package.json": JSON.stringify({
      name: "mobile",
      dependencies: { "react-native": "0.80.0" },
    }),
    "mobile/tsconfig.json": JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }),
    "mobile/src/config.ts": "export const verbose = false;\n",
    "web/package.json": JSON.stringify({ name: "web", dependencies: { lodash: "4.0.0" } }),
    "web/tsconfig.json": JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }),
    "web/src/config.ts": "export const verbose = false;\n",
  };
  const types = (change: Record<string, string>) => {
    const dir = repo(base, change);
    install(dir, { "node_modules/tool/package.json": JSON.stringify({ name: "tool" }) });
    return check(options(dir)).rows.find((row) => row.id === "types")!;
  };
  const uses = (name: string) => `export const verbose: boolean = ${name};\n`;
  assert.equal(types({ "mobile/src/config.ts": uses("__DEV__") }).status, "pass");
  const typo = types({ "mobile/src/config.ts": uses("__DEVV__") });
  assert.equal(typo.status, "fail");
  assert.match(
    typo.detail,
    /^mobile\/src\/config\.ts: TS2552 at line 1: .*Did you mean '__DEV__'\?/,
  );
  const web = types({ "web/src/config.ts": uses("__DEV__") });
  assert.equal(web.status, "fail");
  assert.match(web.detail, /^web\/src\/config\.ts: TS2304 at line 1/);
});

test("an uninstalled Vite package knows import.meta.env and glob; its own env types still hold, and a package without Vite is red", () => {
  // LexCraft: app/ declares vite, its tsconfig loads vite/client, and nobody installed it.
  // Vite's own types declare import.meta.env, so without them every use of it was red.
  const base = {
    ".gitignore": "node_modules/\n",
    "app/package.json": JSON.stringify({ name: "app", devDependencies: { vite: "7.0.0" } }),
    "app/tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, types: ["vite/client"] },
      include: ["src"],
    }),
    "app/src/vite-env.d.ts":
      '/// <reference types="vite/client" />\ninterface ImportMetaEnv { readonly VITE_COUNT: number }\n',
    "app/src/config.ts": "export const base = '/';\n",
    "web/package.json": JSON.stringify({ name: "web", dependencies: { lodash: "4.0.0" } }),
    "web/tsconfig.json": JSON.stringify({ compilerOptions: { strict: true }, include: ["src"] }),
    "web/src/config.ts": "export const base = '/';\n",
  };
  const types = (change: Record<string, string>) =>
    check(options(repo(base, change))).rows.find((row) => row.id === "types")!;
  const right = [
    "export const base: string = `${import.meta.env.BASE_URL}illustrations/`;",
    "export const api: string = import.meta.env.VITE_API_URL || '/api';",
    "export const count: number = import.meta.env.VITE_COUNT;",
    "export const dev: boolean = import.meta.env.DEV;",
    "export const files = import.meta.glob<string>(['./*.ts'], { eager: true });",
    "",
  ].join("\n");
  const passed = types({ "app/src/config.ts": right });
  assert.equal(passed.status, "pass", passed.detail);
  const own = types({
    "app/src/config.ts": "export const n: string = import.meta.env.VITE_COUNT;\n",
  });
  assert.equal(own.status, "fail");
  assert.match(
    own.detail,
    /^app\/src\/config\.ts: TS2322 at line 1: Type 'number' is not assignable to type 'string'/,
  );
  const typo = types({ "app/src/config.ts": "export const base = import.meta.envv.BASE_URL;\n" });
  assert.equal(typo.status, "fail");
  assert.match(typo.detail, /^app\/src\/config\.ts: TS2551 at line 1: .*Did you mean 'env'\?/);
  const web = types({ "web/src/config.ts": "export const base = import.meta.env.BASE_URL;\n" });
  assert.equal(web.status, "fail");
  assert.match(
    web.detail,
    /^web\/src\/config\.ts: TS2339 at line 1: Property 'env' does not exist on type 'ImportMeta'/,
  );
});

test("a value typed unknown only because its package is not installed is amber; other unknown errors stay red", () => {
  // birdgo: React not installed, so useState is any and Object.values of what it gives is unknown[].
  // With React's types the line is right, so it is worth a look, naming the package.
  const base = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({ name: "t", private: true, dependencies: { react: "18.2.0" } }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "es2022" },
      include: ["src"],
    }),
    "src/fled.ts": "export const fled = 0;\n",
  };
  const types = (code: string) =>
    check(options(repo(base, { "src/fled.ts": code }))).rows.find((row) => row.id === "types")!;
  const fromReact = [
    'import { useState } from "react";',
    "export function useFled(now: number) {",
    "  const [fled, setFled] = useState<Record<string, number>>({});",
    "  const next = Math.min(...Object.values(fled).filter((until) => until > now));",
    "  setFled((current) => Object.fromEntries(Object.entries(current).filter(([, until]) => until > now)));",
    "  return next;",
    "}",
    "",
  ].join("\n");
  const amber = types(fromReact);
  assert.equal(amber.status, "warn", amber.detail);
  assert.match(
    amber.detail,
    /^Untyped only because a package is not installed, worth a look: src\/fled\.ts: TS2345 at line 4: .*\(through "react", which is not installed\)/,
  );
  // The same file, with an unknown that comes from its own code: red, as before.
  const own = types(
    `${fromReact}export function message(): string {\n  try {\n    return "";\n  } catch (e) {\n    return e.message;\n  }\n}\n`,
  );
  assert.equal(own.status, "fail");
  assert.match(own.detail, /^src\/fled\.ts: TS18046 at line 12: 'e' is of type 'unknown'\.$/);
});

test("a monorepo app's own path alias, with no baseUrl, is its own folder: an error through it is found", () => {
  // opencmo: apps/web/tsconfig.json maps "@/*" to "./*". Read from the repository's root, the alias
  // led nowhere, so Types took "@/lib/…" for a package not installed and its values for `any`.
  const base = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["apps/*"] }),
    "apps/web/package.json": JSON.stringify({ name: "web", private: true }),
    "apps/web/tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, paths: { "@/*": ["./*"] } },
    }),
    "apps/web/lib/card.ts":
      "export function card(): { lines: string[] } {\n  return { lines: [] };\n}\n",
    "apps/web/page.ts": "export const n = 0;\n",
  };
  const page = 'import { card } from "@/lib/card";\nexport const n: number = card().lines[0];\n';
  const result = check(options(repo(base, { "apps/web/page.ts": page })));
  const types = result.rows.find((row) => row.id === "types")!;
  assert.equal(types.status, "fail", types.detail);
  assert.match(
    types.detail,
    /^apps\/web\/page\.ts: TS2322 at line 2: Type 'string' is not assignable to type 'number'\.$/,
  );
  assert.doesNotMatch(types.detail, /not installed/);
  assert.equal(result.rows.find((row) => row.id === "imports")!.status, "pass");
});

test("a generated file the .gitignore leaves out is amber in Types too, and so is what comes from it; a missing file it does not leave out stays red", () => {
  // Prisma 7 writes the client into the project (src/generated/prisma) and the .gitignore leaves it
  // out. Imports does not count such an import red, so Types does not either.
  const base = {
    ".gitignore": "node_modules/\n/src/generated/prisma\n",
    "package.json": JSON.stringify({ name: "t", private: true }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "es2022",
        module: "esnext",
        moduleResolution: "bundler",
      },
      include: ["src"],
    }),
    "src/db.ts":
      'import { PrismaClient } from "./generated/prisma/client";\n\nexport const prisma = new PrismaClient();\n',
    "src/shifts.ts": "export const ids: number[] = [];\n",
  };
  // Installed, so the project's own strict settings stand and an untyped callback is an error.
  const types = (change: Record<string, string>) => {
    const dir = repo(base, change);
    install(dir, { "node_modules/.keep/package.json": "{}" });
    return check(options(dir)).rows.find((row) => row.id === "types")!;
  };
  const shifts = [
    'import { prisma } from "./db";',
    "",
    "export async function ids(): Promise<number[]> {",
    "  const rows = await prisma.shift.findMany();",
    "  return rows.map((row) => row.id);",
    "}",
    "",
  ].join("\n");
  const traced = types({ "src/shifts.ts": shifts });
  assert.equal(traced.status, "warn", traced.detail);
  assert.match(
    traced.detail,
    /^Untyped only because a file a build makes is not there, worth a look: src\/shifts\.ts: TS7006 at line 5: Parameter 'row' implicitly has an 'any' type\. \(through "\.\/generated\/prisma\/client", which a build or a setup step makes: \.gitignore leaves out "\/src\/generated\/prisma"\)$/,
  );
  // The import itself, in a file the change adds.
  const direct = types({
    "src/client.ts": 'export { PrismaClient } from "./generated/prisma/client";\n',
  });
  assert.equal(direct.status, "warn", direct.detail);
  assert.match(
    direct.detail,
    /src\/client\.ts: TS2307 at line 1: Cannot find module '\.\/generated\/prisma\/client'.* \(through /,
  );
  // A missing file nothing makes: red, as before.
  const typo = types({
    "src/client.ts": 'export { PrismaClient } from "./generatd/prisma/client";\n',
  });
  assert.equal(typo.status, "fail");
  assert.match(
    typo.detail,
    /^src\/client\.ts: TS2307 at line 1: Cannot find module '\.\/generatd\/prisma\/client'/,
  );
});

test("a Prisma client nobody generated is amber and says to run prisma generate; generated, its types hold", () => {
  // bynder and planning-hcr: @prisma/client is installed, but its types are
  // `export * from '.prisma/client/default'`, which only `prisma generate` writes.
  const base = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({
      name: "t",
      private: true,
      dependencies: { "@prisma/client": "6.19.0" },
    }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "es2022",
        module: "esnext",
        moduleResolution: "bundler",
      },
      include: ["src"],
    }),
    "src/db.ts":
      'import { PrismaClient } from "@prisma/client";\n\nexport const prisma = new PrismaClient();\n',
    "src/shifts.ts": "export const ids: number[] = [];\n",
  };
  const prismaClient = {
    "node_modules/@prisma/client/package.json": JSON.stringify({
      name: "@prisma/client",
      version: "6.19.0",
      types: "index.d.ts",
    }),
    "node_modules/@prisma/client/index.d.ts": "export * from '.prisma/client/default'\n",
  };
  const generated = {
    "node_modules/.prisma/client/package.json": JSON.stringify({
      name: ".prisma/client",
      types: "default.d.ts",
    }),
    "node_modules/.prisma/client/default.d.ts":
      "export type Shift = { id: number };\nexport declare class PrismaClient {\n  shift: { findMany(): Promise<Shift[]> };\n}\n",
  };
  const types = (code: string, more: Record<string, string> = {}) => {
    const dir = repo(base, { "src/shifts.ts": code });
    install(dir, { ...prismaClient, ...more });
    return check(options(dir)).rows.find((row) => row.id === "types")!;
  };
  const shifts = [
    'import type { Shift } from "@prisma/client";',
    'import { prisma } from "./db";',
    "",
    "export async function ids(): Promise<number[]> {",
    "  const rows = await prisma.shift.findMany();",
    "  return rows.map((row) => row.id);",
    "}",
    "export const first = (shift: Shift) => shift.id;",
    "",
  ].join("\n");
  const amber = types(shifts);
  assert.equal(amber.status, "warn", amber.detail);
  assert.match(
    amber.detail,
    /^Untyped only because a package's generated types are not there, worth a look: src\/shifts\.ts: TS2305 at line 1: Module '"@prisma\/client"' has no exported member 'Shift'\. \(through "@prisma\/client", whose generated types are not there: run "prisma generate" before the check\)/,
  );
  // The callback's parameter, untyped only because prisma is (traced through ./db): amber too.
  const callback = types(
    shifts
      .replace('import type { Shift } from "@prisma/client";\n', "")
      .replace(/export const first.*\n/, ""),
  );
  assert.equal(callback.status, "warn", callback.detail);
  assert.match(
    callback.detail,
    /src\/shifts\.ts: TS7006 at line 5: Parameter 'row' implicitly has an 'any' type\. \(through "@prisma\/client", whose generated types/,
  );
  // An error of the file's own stays red beside them.
  const own = types(`${shifts}export const n: number = "x";\n`);
  assert.equal(own.status, "fail");
  assert.match(own.detail, /^src\/shifts\.ts: TS2322 at line 9:/);
  // Generated, the client's own types judge the code: a wrong use is red.
  assert.equal(types(shifts, generated).status, "pass");
  const wrong = types(shifts.replace("Promise<number[]>", "Promise<string[]>"), generated);
  assert.equal(wrong.status, "fail");
  assert.match(wrong.detail, /^src\/shifts\.ts: TS2322 at line 6:/);
});

test("an import the lockfile installs only through a declared package stays red, and says why it runs", () => {
  // birdgo: on Expo 51, expo depends on @expo/vector-icons and npm installs it at the top, so the
  // undeclared import runs today. On Expo 58, expo no longer depends on it, and it would break.
  const lock = (expoDeps: Record<string, string>, iconsAt: string | null) =>
    JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "app", dependencies: { expo: "~51.0.28" } },
        "node_modules/expo": { version: "51.0.39", dependencies: expoDeps },
        ...(iconsAt ? { [iconsAt]: { version: "14.0.4" } } : {}),
      },
    });
  const base = (lockfile: string | null) => ({
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({
      name: "app",
      private: true,
      dependencies: { expo: "~51.0.28" },
    }),
    ...(lockfile ? { "package-lock.json": lockfile } : {}),
    "App.js": "export const app = 1;\n",
  });
  const imports = (lockfile: string | null) =>
    check(
      options(
        repo(base(lockfile), {
          "App.js":
            'import Ionicons from "@expo/vector-icons/Ionicons";\nexport const app = Ionicons;\n',
        }),
      ),
    ).rows.find((row) => row.id === "imports")!;
  const through = imports(
    lock({ "@expo/vector-icons": "^14.0.3" }, "node_modules/@expo/vector-icons"),
  );
  assert.equal(through.status, "fail");
  assert.equal(
    through.detail,
    'App.js: imports "@expo/vector-icons" at line 1, which is not in package.json. It runs only because "expo" depends on it, so add it to package.json',
  );
  // Expo 58 (expo does not depend on it), installed only inside expo's own node_modules, or no
  // lockfile: nothing installs it where this import looks, so it is said plainly.
  for (const lockfile of [
    lock({}, null),
    lock({ "@expo/vector-icons": "^14.0.3" }, "node_modules/expo/node_modules/@expo/vector-icons"),
    null,
  ]) {
    const plain = imports(lockfile);
    assert.equal(plain.status, "fail");
    assert.match(plain.detail, /which is not in package\.json$/);
  }
});

test("with pnpm, the same import says pnpm keeps it to expo, unless .npmrc hoists everything", () => {
  const lock = [
    "lockfileVersion: '9.0'",
    "",
    "importers:",
    "",
    "  .:",
    "    dependencies:",
    "      expo:",
    "        specifier: ~51.0.28",
    "        version: 51.0.39",
    "",
    "packages:",
    "",
    "  '@expo/vector-icons@14.0.4':",
    "    resolution: {integrity: sha512-x}",
    "",
    "  expo@51.0.39:",
    "    resolution: {integrity: sha512-y}",
    "",
    "snapshots:",
    "",
    "  '@expo/vector-icons@14.0.4': {}",
    "",
    "  expo@51.0.39:",
    "    dependencies:",
    "      '@expo/vector-icons': 14.0.4",
    "",
  ].join("\n");
  const base = (more: Record<string, string>) => ({
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({
      name: "app",
      private: true,
      dependencies: { expo: "~51.0.28" },
    }),
    "pnpm-lock.yaml": lock,
    "App.js": "export const app = 1;\n",
    ...more,
  });
  const imports = (more: Record<string, string>) =>
    check(
      options(
        repo(base(more), {
          "App.js":
            'import Ionicons from "@expo/vector-icons/Ionicons";\nexport const app = Ionicons;\n',
        }),
      ),
    ).rows.find((row) => row.id === "imports")!;
  const strict = imports({});
  assert.equal(strict.status, "fail");
  assert.equal(
    strict.detail,
    'App.js: imports "@expo/vector-icons" at line 1, which is not in package.json. "expo" depends on it, but pnpm installs it only for "expo", so this import cannot find it: add it to package.json',
  );
  const hoisted = imports({ ".npmrc": "node-linker=hoisted\n" });
  assert.equal(hoisted.status, "fail");
  assert.match(
    hoisted.detail,
    /It runs only because "expo" depends on it, so add it to package\.json$/,
  );
  // Imported for its types only, nothing runs: it is the type check that cannot find it.
  const typed = check(
    options(
      repo(base({}), {
        "App.ts":
          'import type { IconProps } from "@expo/vector-icons";\nexport type P = IconProps<string>;\n',
      }),
    ),
  ).rows.find((row) => row.id === "imports")!;
  assert.equal(typed.status, "fail");
  assert.equal(
    typed.detail,
    'App.ts: imports "@expo/vector-icons" at line 1, which is not in package.json. "expo" depends on it, but pnpm installs it only for "expo", so the type check cannot find it: add it to package.json',
  );
});

test("a test runner's typed globals are the project's own, not Agent Check's untyped stand-ins", () => {
  // mystme: tsconfig loads vitest/globals, which types `vi`. Agent Check's shim also declared
  // `vi: any`, its `any` won, and `vi.fn<T>()` was "untyped function calls may not accept type arguments".
  const base = {
    ".gitignore": "node_modules/\n",
    "package.json": JSON.stringify({
      name: "t",
      private: true,
      devDependencies: { vitest: "2.1.8" },
    }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, target: "es2022", types: ["vitest/globals"] },
      include: ["src"],
    }),
    "src/a.test.ts": "export {};\n",
  };
  const types = (code: string) => {
    const dir = repo(base, { "src/a.test.ts": code });
    install(dir, {
      "node_modules/vitest/package.json": JSON.stringify({
        name: "vitest",
        exports: { "./globals": { types: "./globals.d.ts" } },
      }),
      "node_modules/vitest/globals.d.ts":
        "declare global {\n  const vi: { fn<T extends (...args: any[]) => any = (...args: any[]) => any>(impl?: T): T };\n}\nexport {};\n",
    });
    return check(options(dir)).rows.find((row) => row.id === "types")!;
  };
  const typed = types("export const parse = vi.fn<(code: string) => number>(() => 1);\n");
  assert.equal(typed.status, "pass", typed.detail);
  // vitest's own type for `vi` holds: a wrong use of what it returns is still red.
  const wrong = types("export const n: string = vi.fn<() => number>(() => 1)();\n");
  assert.equal(wrong.status, "fail");
  assert.match(wrong.detail, /^src\/a\.test\.ts: TS2322 at line 1/);
});

test("an alias to a file the .gitignore leaves out is amber too, matched with the extension the import leaves off", () => {
  // OpenHands: `#/*` is `./src/*`, and `make build` writes src/i18n/declaration.ts, which the
  // .gitignore names with its extension.
  const base = {
    ".gitignore": "node_modules/\nsrc/i18n/declaration.ts\n",
    "package.json": JSON.stringify({ name: "t", private: true }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, paths: { "#/*": ["./src/*"] } },
      include: ["src"],
    }),
    "src/pins.ts": "export const pins = 1;\n",
  };
  const imports = (code: string) =>
    check(options(repo(base, { "src/pins.ts": code }))).rows.find((row) => row.id === "imports")!;
  const made = imports(
    'import { I18nKey } from "#/i18n/declaration";\nexport const key = I18nKey;\n',
  );
  assert.equal(made.status, "warn", made.detail);
  assert.match(
    made.detail,
    /src\/pins\.ts: imports "#\/i18n\/declaration" at line 1, which is not in the repository: \.gitignore leaves out "src\/i18n\/declaration\.ts"/,
  );
  const typo = imports(
    'import { I18nKey } from "#/i18n/declaraton";\nexport const key = I18nKey;\n',
  );
  assert.equal(typo.status, "fail");
  assert.match(
    typo.detail,
    /imports "#\/i18n\/declaraton" at line 1, which does not exist in the project$/,
  );
});

test("an import of a file the .gitignore leaves out is amber, as a build makes it; any other missing file stays red", () => {
  // vibeweb: the Cloudflare worker imports ./.open-next/worker.js, which OpenNext's build makes and
  // .gitignore leaves out. A fresh checkout never has it, so its absence is no mistake.
  const base = (ignore: string) => ({
    ".gitignore": ignore,
    "package.json": JSON.stringify({ name: "t", private: true }),
    "hosting/worker.mjs": "export default {};\n",
  });
  const imports = (ignore: string, target: string) =>
    check(
      options(
        repo(base(ignore), {
          "hosting/worker.mjs": `import handler from "${target}";\nexport default handler;\n`,
        }),
      ),
    ).rows.find((row) => row.id === "imports")!;
  const built = imports("node_modules/\n.open-next\n", "./.open-next/worker.js");
  assert.equal(built.status, "warn", built.detail);
  assert.equal(
    built.detail,
    'Made by a build or a setup step, worth a look: hosting/worker.mjs: imports "./.open-next/worker.js" at line 1, which is not in the repository: .gitignore leaves out ".open-next", so something must make it first (a build or a setup step)',
  );
  // Anchored to the .gitignore's folder: /hosting/.cache/ matches, /.cache/ does not.
  assert.equal(imports("/hosting/.cache/\n", "./.cache/w.js").status, "warn");
  assert.equal(imports("/.cache/\n", "./.cache/w.js").status, "fail");
  // Not ignored, or taken back in with !: a missing file, red as before.
  assert.equal(imports("node_modules/\n", "./.open-next/worker.js").status, "fail");
  assert.equal(
    imports(".open-next/*\n!.open-next/worker.js\n", "./.open-next/worker.js").status,
    "fail",
  );
});

test("with pnpm's linked install, a package's own dependencies are found beside it", () => {
  // pnpm puts `matchers` in node_modules/.pnpm and links it into node_modules. Its own dependency,
  // `inner`, sits beside it there and not at the top, as it would with npm. Read from the link,
  // `Assertion` lost what `inner` gives it, and every `.not` was red where `tsc` said nothing.
  const base = {
    ".gitignore": "node_modules/\n",
    "tsconfig.json": TSCONFIG,
    "package.json": JSON.stringify({
      name: "t",
      private: true,
      devDependencies: { matchers: "1.0.0" },
    }),
    "src/a.test.ts": 'import { expect } from "matchers";\n\nexpect(1).toBe(1);\n',
  };
  const dir = repo(base, {
    "src/a.test.ts": 'import { expect } from "matchers";\n\nexpect(1).not.toBe(2);\n',
  });
  const store = "node_modules/.pnpm/matchers@1.0.0/node_modules";
  install(dir, {
    [`${store}/matchers/package.json`]: JSON.stringify({ name: "matchers", types: "index.d.ts" }),
    [`${store}/matchers/index.d.ts`]:
      'import type { Base } from "inner";\n' +
      "export interface Assertion<T> extends Base<T> {\n  toBe(value: T): void;\n}\n" +
      "export declare function expect<T>(value: T): Assertion<T>;\n",
    [`${store}/inner/package.json`]: JSON.stringify({ name: "inner", types: "index.d.ts" }),
    [`${store}/inner/index.d.ts`]:
      "export interface Base<T> {\n  not: { toBe(value: T): void };\n}\n",
  });
  symlinkSync(
    ".pnpm/matchers@1.0.0/node_modules/matchers",
    join(dir, "node_modules/matchers"),
    "junction",
  );
  assert.equal(check(options(dir)).rows.find((row) => row.id === "types")!.status, "pass");
  // And the types are the real ones: a wrong argument is still red.
  writeFileSync(
    join(dir, "src/a.test.ts"),
    'import { expect } from "matchers";\n\nexpect(1).not.toBe("2");\n',
  );
  git(dir, "commit", "-q", "-am", "wrong");
  const types = check(options(dir)).rows.find((row) => row.id === "types")!;
  assert.equal(types.status, "fail");
  assert.match(types.detail, /^src\/a\.test\.ts: TS2345 at line 3/);
});

test("a tsconfig.json that extends an installed shared config gets that config's options", () => {
  // The shared config sets the condition the project's own package name resolves through. Without
  // it, `Props` was `any`, so `option` was an implicit any, red under strict, where `tsc` said nothing.
  const base = {
    ".gitignore": "node_modules/\n",
    "tsconfig.json": JSON.stringify({ extends: "@co/tsconfig/library.json" }),
    "package.json": JSON.stringify({
      name: "@co/ui",
      private: true,
      exports: { "./*": { source: "./src/*.ts", types: "./dist/*.d.ts" } },
      devDependencies: { "@co/tsconfig": "1.0.0" },
    }),
    "src/type.ts": "export interface Props {\n  options: readonly { value: string }[];\n}\n",
  };
  const pick =
    'import type { Props } from "@co/ui/type";\n\n' +
    "export function first({ options }: Props): number {\n" +
    '  return options.findIndex((option) => option.value === "a");\n}\n';
  const dir = repo(base, { "src/pick.ts": pick });
  install(dir, {
    "node_modules/@co/tsconfig/package.json": JSON.stringify({
      name: "@co/tsconfig",
      exports: { "./library.json": "./configuration/library.json" },
    }),
    "node_modules/@co/tsconfig/configuration/library.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        module: "esnext",
        moduleResolution: "bundler",
        customConditions: ["source"],
        types: [],
      },
    }),
  });
  assert.equal(check(options(dir)).rows.find((row) => row.id === "types")!.status, "pass");
  writeFileSync(join(dir, "src/pick.ts"), pick.replace("option.value", "option.valu"));
  git(dir, "commit", "-q", "-am", "wrong");
  const types = check(options(dir)).rows.find((row) => row.id === "types")!;
  assert.equal(types.status, "fail");
  assert.match(
    types.detail,
    /^src\/pick\.ts: TS2551 at line 4: Property 'valu' does not exist on type '\{ value: string; \}'/,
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

test("a monorepo with no root test script runs its workspaces' tests instead of passing them by", () => {
  const red = check(options(repo(monorepo, breakApi), { runTests: true }));
  assert.equal(red.verdict, "red");
  assert.match(
    testsRow(red).detail,
    /^`npm run test --workspaces --if-present` fails on this runner: /,
  );
  const nothing = repo(
    { "README.md": "# docs\n", "src/a.js": "exports.a = 1;\n" },
    {
      "src/a.js": "exports.a = 2;\n",
    },
  );
  const row = testsRow(check(options(nothing, { runTests: true })));
  assert.equal(row.status, "skip");
  assert.match(
    row.detail,
    /^Not run: there is no package\.json, and no turbo, nx, workspace, Python, Cargo or Go project/,
  );
});

test("a Python project's tests run on a Python-only change, when nothing else names them", () => {
  // A stand-in tox on PATH, so this runs the same with or without Python here: it fails when calc.py subtracts.
  const bin = mkdtempSync(join(tmpdir(), "agent-check-bin-"));
  writeFileSync(
    join(bin, "tox"),
    '#!/bin/sh\nif grep -q "a - b" calc.py; then echo "FAIL test_add"; exit 1; fi\necho passed\n',
  );
  chmodSync(join(bin, "tox"), 0o755);
  writeFileSync(
    join(bin, "tox.cmd"),
    '@findstr /C:"a - b" calc.py >nul && (echo FAIL test_add& exit /b 1)\r\n@echo passed\r\n',
  );
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path ?? ""}`;
  try {
    const py = { "tox.ini": "[tox]\n", "calc.py": "def add(a, b):\n    return a + b\n" };
    const red = testsRow(
      check(
        options(repo(py, { "calc.py": "def add(a, b):\n    return a - b\n" }), { runTests: true }),
      ),
    );
    assert.equal(red.status, "fail");
    assert.match(red.detail, /^`tox` fails on this runner: FAIL test_add/);
    const green = testsRow(
      check(
        options(repo(py, { "calc.py": "def add(a, b):\n    return b + a\n" }), { runTests: true }),
      ),
    );
    assert.equal(green.status, "pass");
    // A package.json for tooling, never installed, does not make a tox project's tests red: tox does not use it.
    const tooling = {
      ...py,
      "package.json": JSON.stringify({
        name: "py",
        private: true,
        devDependencies: { prettier: "3.0.0" },
      }),
    };
    const pyRed = testsRow(
      check(
        options(repo(tooling, { "calc.py": "def add(a, b):\n    return a - b\n" }), {
          runTests: true,
        }),
      ),
    );
    assert.match(pyRed.detail, /^`tox` fails on this runner: FAIL test_add/);
  } finally {
    process.env.PATH = path;
  }
});

const slow = (ms: number) => `setTimeout(() => console.log("done"), ${ms});\n`;
const timed = {
  "package.json": JSON.stringify({ name: "t", private: true, scripts: { test: "node test.js" } }),
  "test.js": 'require("./wait.js");\n',
};

test("a run that times out is amber, not red, when the base does not finish either", () => {
  const dir = repo({ ...timed, "wait.js": slow(30_000) }, { "wait.js": slow(31_000) });
  const result = check(options(dir, { runTests: true, timeoutMs: 1_500 }));
  const row = testsRow(result);
  assert.equal(row.status, "warn");
  assert.match(
    row.detail,
    /^Timed out on this runner, not blamed on this change: did not finish in 0 minutes, and the base did not finish either\./,
  );
  assert.equal(result.exitCode, 0);
});

test("a run that times out is red when the base finishes in that time", () => {
  const dir = repo({ ...timed, "wait.js": slow(10) }, { "wait.js": slow(60_000) });
  // The limit has to cover starting npm and node on the base, which on a loaded Windows runner takes
  // longer than 1.5 s; 20 s is still under half a minute, so the limit still reads as 0 minutes.
  const row = testsRow(check(options(dir, { runTests: true, timeoutMs: 20_000 })));
  assert.equal(row.status, "fail");
  assert.match(row.detail, /did not finish in 0 minutes, and the base finished in that time\./);
});

const declared = {
  "package.json": JSON.stringify({
    name: "t",
    private: true,
    scripts: { test: "node test.js" },
    dependencies: { kit: "1.0.0", other: "1.0.0" },
  }),
  "tsconfig.json": TSCONFIG,
  ".gitignore": "node_modules\n",
  "test.js": 'console.log("ok");\n',
  "src/a.ts": "export const a = 1;\n",
};
const usesBoth = {
  "src/a.ts":
    'import { make } from "other";\nimport { kit } from "kit";\nexport const a = make((x) => x);\nexport const b: string = kit;\n',
};
const installKit = (dir: string) => {
  mkdirSync(join(dir, "node_modules", "kit"), { recursive: true });
  writeFileSync(
    join(dir, "node_modules", "kit", "package.json"),
    JSON.stringify({ name: "kit", version: "1.0.0", types: "index.d.ts" }),
  );
  writeFileSync(
    join(dir, "node_modules", "kit", "index.d.ts"),
    "export declare const kit: string;\n",
  );
};
const rowOf = (
  result: { rows: Array<{ id: string; status: string; detail: string }> },
  id: string,
) => result.rows.find((row) => row.id === id)!;

test("dependencies declared and not installed, the same at the base: Tests is amber, not a skip that reads as clear", () => {
  // bull-sys/mlbb-cyber-assistant#2: the install failed on this runner (a native package would not build)
  // and the change touched no package, so the base's install fails the same way.
  const dir = repo(declared, usesBoth);
  const result = check(options(dir, { runTests: true }));
  const tests = rowOf(result, "tests");
  assert.equal(tests.status, "warn");
  assert.match(
    tests.detail,
    /^Not run, not blamed on this change: package\.json declares 2 packages and none are installed \(kit, other\)/,
  );
  assert.match(
    tests.detail,
    /does not edit what gets installed .*so the same install fails at the base\.$/,
  );
  assert.equal(result.verdict, "clear");
  assert.equal(result.exitCode, 0);
  // Tests turned off: nothing to install for, so nothing amber.
  assert.equal(rowOf(check(options(dir)), "tests").status, "skip");
});

test("a change to package.json's scripts only does not make a failed install the change's", () => {
  // Jhoncstro/apresentation-jhonatas#1: a stale lockfile at the base, and the change added a script.
  const scripts = JSON.parse(declared["package.json"]) as { scripts: Record<string, string> };
  scripts.scripts.lint = "eslint .";
  const dir = repo(
    { ...declared, "bun.lock": "{}\n" },
    { ...usesBoth, "package.json": JSON.stringify(scripts, null, 2) },
  );
  const tests = rowOf(check(options(dir, { runTests: true })), "tests");
  assert.equal(tests.status, "warn");
  assert.match(tests.detail, /^Not run, not blamed on this change: /);
});

test("the base installs and the change's new package does not: Tests is red and names it", () => {
  const base = JSON.parse(declared["package.json"]) as { dependencies: Record<string, string> };
  delete base.dependencies.other;
  const dir = repo(
    { ...declared, "package.json": JSON.stringify(base) },
    { ...usesBoth, "package.json": declared["package.json"] },
  );
  installKit(dir);
  const result = check(options(dir, { runTests: true }));
  const tests = rowOf(result, "tests");
  assert.equal(tests.status, "fail");
  assert.match(
    tests.detail,
    /^Not run: the install did not finish: 1 of 2 packages in package\.json are not in node_modules \(other\)\./,
  );
  assert.match(tests.detail, /This change edits what gets installed \(package\.json\)/);
  assert.equal(result.verdict, "red");
});

test("a change that edits the lockfile owns a failed install", () => {
  const dir = repo(
    { ...declared, "package-lock.json": "{}\n" },
    { ...usesBoth, "package-lock.json": '{"lockfileVersion":3}\n' },
  );
  const tests = rowOf(check(options(dir, { runTests: true })), "tests");
  assert.equal(tests.status, "fail");
  assert.match(
    tests.detail,
    /^Not run: package\.json declares 2 packages and none are installed \(kit, other\)/,
  );
  assert.match(tests.detail, /This change edits what gets installed \(package-lock\.json\)/);
});

test("in a working directory, the root's lockfile counts and another project's package.json does not", () => {
  const nested = Object.fromEntries(
    Object.entries(declared).map(([path, text]) => [`apps/web/${path}`, text]),
  );
  const other = JSON.stringify({
    name: "other-app",
    private: true,
    dependencies: { kit: "1.0.0" },
  });
  const base = {
    ...nested,
    ".gitignore": "node_modules\n",
    "pnpm-lock.yaml": "a\n",
    "apps/api/package.json": other,
  };
  const change = { "apps/web/src/a.ts": usesBoth["src/a.ts"] };
  const elsewhere = repo(base, {
    ...change,
    "apps/api/package.json": JSON.stringify({
      name: "other-app",
      private: true,
      dependencies: { kit: "2.0.0" },
    }),
  });
  assert.equal(
    rowOf(check(options(join(elsewhere, "apps/web"), { runTests: true })), "tests").status,
    "warn",
  );
  const root = repo(base, { ...change, "pnpm-lock.yaml": "b\n" });
  const tests = rowOf(check(options(join(root, "apps/web"), { runTests: true })), "tests");
  assert.equal(tests.status, "fail");
  assert.match(tests.detail, /edits what gets installed \(pnpm-lock\.yaml\)/);
});

test("a detected JS command with its packages missing is amber too, not run on half an install", () => {
  const withDeps = {
    ...monorepo,
    "package.json": JSON.stringify({
      name: "mono",
      private: true,
      workspaces: ["packages/*"],
      devDependencies: { kit: "1.0.0" },
    }),
  };
  const row = testsRow(check(options(repo(withDeps, breakApi), { runTests: true })));
  assert.equal(row.status, "warn");
  assert.match(
    row.detail,
    /^Not run, not blamed on this change: package\.json declares 1 package and none are installed \(kit\)/,
  );
});

test("a half-finished install the change did not cause is amber, and Types does not blame the change for the missing packages", () => {
  // bjohnson1279/tampermonkey_collection#283: the package manager stopped partway, and the change was one test file.
  const dir = repo(declared, usesBoth);
  installKit(dir);
  const result = check(options(dir, { runTests: true }));
  const tests = rowOf(result, "tests");
  assert.equal(tests.status, "warn");
  assert.match(
    tests.detail,
    /^Not run, not blamed on this change: the install did not finish: 1 of 2 packages in package\.json are not in node_modules \(other\)\./,
  );
  // With half the types, strict Types would call make((x) => x) an implicit any (TS7006): tsc with the install would not.
  assert.equal(rowOf(result, "types").status, "pass");
});

test("a real test failure with a finished install stays red", () => {
  const failing = JSON.parse(declared["package.json"]) as { scripts: Record<string, string> };
  failing.scripts.test =
    "node -e \"process.exit(require('fs').readFileSync('src/a.ts','utf8').includes('2') ? 1 : 0)\"";
  const dir = repo(
    { ...declared, "package.json": JSON.stringify(failing) },
    { "src/a.ts": "export const a = 2;\n" },
  );
  installKit(dir);
  mkdirSync(join(dir, "node_modules", "other"), { recursive: true });
  writeFileSync(
    join(dir, "node_modules", "other", "package.json"),
    JSON.stringify({ name: "other" }),
  );
  const result = check(options(dir, { runTests: true }));
  assert.equal(rowOf(result, "tests").status, "fail");
  assert.equal(result.verdict, "red");
});

test("the base's tests borrow the project's packages and leave them where they are", () => {
  const failing = JSON.parse(declared["package.json"]) as { scripts: Record<string, string> };
  failing.scripts.test = 'node -e "process.exit(1)"';
  const dir = repo(
    { ...declared, "package.json": JSON.stringify(failing) },
    { "src/a.ts": "export const a = 2;\n" },
  );
  installKit(dir);
  mkdirSync(join(dir, "node_modules", "other"), { recursive: true });
  writeFileSync(
    join(dir, "node_modules", "other", "package.json"),
    JSON.stringify({ name: "other" }),
  );
  const installed = () => readdirSync(join(dir, "node_modules"), { recursive: true }).sort();
  const before = installed();
  // Amber, not red: the base's tests failed too, and without the packages they would not have run.
  assert.equal(rowOf(check(options(dir, { runTests: true })), "tests").status, "warn");
  assert.deepEqual(installed(), before);
  assert.equal(git(dir, "worktree", "list").trim().split("\n").length, 1);
});

test("a finished install runs the tests as before, also when a monorepo hoists the packages to its root", () => {
  const dir = repo(declared, { "src/a.ts": "export const a = 2;\n" });
  installKit(dir);
  mkdirSync(join(dir, "node_modules", "other"), { recursive: true });
  writeFileSync(
    join(dir, "node_modules", "other", "package.json"),
    JSON.stringify({ name: "other" }),
  );
  assert.equal(rowOf(check(options(dir, { runTests: true })), "tests").status, "pass");
  const nested = Object.fromEntries(
    Object.entries(declared).map(([path, text]) => [`apps/web/${path}`, text]),
  );
  const mono = repo(
    { ...nested, ".gitignore": "node_modules\n" },
    { "apps/web/src/a.ts": "export const a = 2;\n" },
  );
  installKit(mono);
  mkdirSync(join(mono, "node_modules", "other"), { recursive: true });
  writeFileSync(
    join(mono, "node_modules", "other", "package.json"),
    JSON.stringify({ name: "other" }),
  );
  assert.equal(
    rowOf(check(options(join(mono, "apps/web"), { runTests: true })), "tests").status,
    "pass",
  );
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
  assert.equal(fromEnv.cwd, resolve("/repo"));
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
  assert.equal(cached.baselineDir, resolve("/repo", ".aperture", "check-baseline"));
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

test("the project's tests get what a step of the workflow gets, not what the action does", () => {
  const step = {
    PATH: "/bin",
    GITHUB_WORKSPACE: "/w",
    NODE_AUTH_TOKEN: "the project's own",
    ACTIONS_STEP_DEBUG: "true",
    INPUTS: "x",
  };
  const env = testEnv({
    ...step,
    "INPUT_GITHUB-TOKEN": "t",
    INPUT_COMMENT: "true",
    STATE_isPost: "true",
    ACTIONS_RUNTIME_TOKEN: "r",
    ACTIONS_RUNTIME_URL: "u",
    ACTIONS_RESULTS_URL: "u",
    ACTIONS_CACHE_URL: "u",
    ACTIONS_CACHE_SERVICE_V2: "true",
  });
  assert.deepEqual(env, { ...step, CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" });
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

test("legacy comments never contact GitHub for forks or privileged events, and refusals leave red checks red", async (t) => {
  const dir = repo(shop, {
    "src/cart.ts":
      'import { formatPrice } from "./prices";\nexport const label = formatPrice(1);\n',
  });
  const out = mkdtempSync(join(tmpdir(), "agent-check-comment-run-"));
  t.after(() => {
    rmSync(out, { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
  });
  const event = join(out, "event.json");
  const summary = join(out, "summary.md");
  const output = join(out, "output.txt");
  const identity = { id: 42, full_name: "acme/shop" };
  const pr = { number: 7, head: { repo: identity }, base: { repo: identity } };
  const calls: string[] = [];
  const printed: string[] = [];
  let deny = true;
  t.mock.method(console, "log", (line: string) => printed.push(line));
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    calls.push(method);
    if (method === "GET") return Response.json([]);
    return Response.json({}, { status: deny ? 403 : 201 });
  });
  const exercise = async (
    payload: unknown,
    eventName: string,
    comment: "true" | "false",
    expectedCalls: string[],
  ) => {
    writeFileSync(event, JSON.stringify(payload));
    writeFileSync(summary, "");
    writeFileSync(output, "");
    calls.length = 0;
    printed.length = 0;
    const code = await main(["--cwd", dir, "--base", "main", "--no-tests", "--no-registry"], {
      GITHUB_ACTIONS: "true",
      GITHUB_EVENT_NAME: eventName,
      GITHUB_REPOSITORY: identity.full_name,
      GITHUB_EVENT_PATH: event,
      GITHUB_STEP_SUMMARY: summary,
      GITHUB_OUTPUT: output,
      INPUT_COMMENT: comment,
      "INPUT_GITHUB-TOKEN": "fixture-token",
    });
    await pendingComment;
    assert.equal(code, 1);
    assert.equal(readFileSync(output, "utf8"), "verdict=red\n");
    assert.match(readFileSync(summary, "utf8"), /checks red/);
    assert.deepEqual(calls, expectedCalls);
    assert(!printed.join("\n").includes("fixture-token"));
  };
  await exercise({ repository: identity, pull_request: pr }, "pull_request", "false", []);
  await exercise(
    {
      repository: identity,
      pull_request: { ...pr, head: { repo: { id: 43, full_name: "fork/shop" } } },
    },
    "pull_request",
    "true",
    [],
  );
  assert.match(printed.join("\n"), /not a verified same-repository/);
  await exercise({ repository: identity, pull_request: pr }, "pull_request_target", "true", []);
  await exercise({ repository: identity, pull_request: pr }, "workflow_run", "true", []);
  await exercise({ repository: identity, pull_request: pr }, "pull_request", "true", [
    "GET",
    "POST",
  ]);
  assert.match(printed.join("\n"), /checks above are unaffected/);
  deny = false;
  await exercise({ repository: identity, pull_request: pr }, "pull_request", "true", [
    "GET",
    "POST",
  ]);
  assert.match(printed.join("\n"), /Comment: created on #7/);
});
