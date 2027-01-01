import assert from "node:assert/strict";
import test from "node:test";
import { quickly } from "../test-helpers.ts";
import {
  collectExports,
  collectImports,
  importIssues,
  joinPath,
  readAliases,
  resolveSpecifier,
} from "./module-graph.ts";

test("joinPath flattens . and .. without touching disk", () => {
  assert.equal(joinPath("src/lib", "./a"), "src/lib/a");
  assert.equal(joinPath("src/lib", "../b/c"), "src/b/c");
  assert.equal(joinPath("src/lib/deep", "../../top"), "src/top");
  assert.equal(joinPath("", "./root"), "root");
});

test("collectImports reads static, type, namespace and dynamic imports", () => {
  const src = [
    'import a from "./a";',
    'import { b, c as d } from "../b";',
    'import type { T } from "@/t";',
    'import * as ns from "pkg/sub";',
    'const m = await import("./dyn");',
    'import "./side-effect";',
  ].join("\n");
  const specs = collectImports("src/x.ts", src).map((r) => r.spec);
  assert.deepEqual(specs, ["./a", "../b", "@/t", "pkg/sub", "./dyn", "./side-effect"]);
  const named = collectImports("src/x.ts", src).find((r) => r.spec === "../b");
  assert.deepEqual(named?.names, ["b", "c"]);
});

test("collectImports marks an import or re-export of types only", () => {
  const src = [
    'import type { A } from "types-a";',
    'import type{ B } from "types-b";',
    'import type * as C from "types-c";',
    'export type { D } from "types-d";',
    'export type * from "types-e";',
    'export type * as F from "types-f";',
    'import { type F } from "inline-f";',
    'import type from "default-named-type";',
    'import type, { g } from "default-and-g";',
    'import { h } from "values-h";',
    'export { i } from "values-i";',
  ].join("\n");
  const typeOnly = collectImports("src/types.ts", src)
    .filter((r) => r.typeOnly)
    .map((r) => r.spec);
  assert.deepEqual(typeOnly, ["types-a", "types-b", "types-c", "types-d", "types-e", "types-f"]);
});

test("collectExports takes declared names, not params or locals", () => {
  const src = [
    "export function f(alpha, beta) { const inner = 1; return inner; }",
    "export class C { m(x) { const y = 1; return y; } }",
    "export const z = 1;",
    "export type W = number;",
    "export default function Q() {}",
  ].join("\n");
  const { names, unknown } = collectExports("a.ts", src);
  assert.equal(unknown, false);
  assert.deepEqual([...names].sort(), ["C", "Q", "W", "default", "f", "z"]);
  for (const local of ["alpha", "beta", "inner", "x", "y"]) {
    assert.equal(names.has(local), false, `${local} leaked into exports`);
  }
});

test("collectExports reads a re-export group", () => {
  const { names } = collectExports("a.ts", 'export { x, y as yy } from "./y";');
  assert.deepEqual([...names].sort(), ["x", "yy"]);
});

test("a star re-export or a destructured export marks the set unknown", () => {
  assert.equal(collectExports("a.ts", 'export * from "./re";').unknown, true);
  assert.equal(collectExports("a.ts", "export const { a, b } = obj;").unknown, true);
});

test("relative specifiers resolve through extensions and index files", () => {
  const files = {
    "src/a.ts": "",
    "src/b/index.tsx": "",
    "src/c.json": "",
  };
  assert.deepEqual(resolveSpecifier("src/x.ts", "./a", files), { kind: "file", path: "src/a.ts" });
  assert.deepEqual(resolveSpecifier("src/x.ts", "./b", files), {
    kind: "file",
    path: "src/b/index.tsx",
  });
  assert.deepEqual(resolveSpecifier("src/x.ts", "./c.json", files), {
    kind: "file",
    path: "src/c.json",
  });
  assert.deepEqual(resolveSpecifier("src/x.ts", "./nope", files), {
    kind: "missing",
    path: "src/nope",
  });
});

test("tsconfig path aliases resolve into the workspace", () => {
  const files = {
    "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
    "src/lib/t.ts": "",
  };
  assert.deepEqual(readAliases(files), [["@/", "src/"]]);
  assert.deepEqual(resolveSpecifier("src/x.ts", "@/lib/t", files), {
    kind: "file",
    path: "src/lib/t.ts",
  });
  assert.deepEqual(resolveSpecifier("src/x.ts", "@/lib/gone", files), {
    kind: "missing",
    path: "src/lib/gone",
  });
});

test("builtins and bare packages are classified, not resolved", () => {
  assert.deepEqual(resolveSpecifier("a.ts", "node:fs", {}), { kind: "unknown" });
  assert.deepEqual(resolveSpecifier("a.ts", "path", {}), { kind: "unknown" });
  assert.deepEqual(resolveSpecifier("a.ts", "https://x.dev/m.js", {}), { kind: "unknown" });
  assert.deepEqual(resolveSpecifier("a.ts", "react", {}), { kind: "external", pkg: "react" });
  assert.deepEqual(resolveSpecifier("a.ts", "react-dom/client", {}), {
    kind: "external",
    pkg: "react-dom",
  });
  assert.deepEqual(resolveSpecifier("a.ts", "@scope/pkg/deep", {}), {
    kind: "external",
    pkg: "@scope/pkg",
  });
});

test("a hallucinated file path is reported", () => {
  const files = { "src/x.ts": 'import { a } from "./nowhere";', "src/a.ts": "export const a = 1;" };
  const issues = importIssues("src/x.ts", files);
  assert.equal(issues.length, 1);
  assert.match(issues[0]!, /"\.\/nowhere" at line \d+, which does not exist/);
});

test("a named import the target does not export is reported", () => {
  const files = {
    "src/x.ts": 'import { missing } from "./a";',
    "src/a.ts": "export const present = 1;",
  };
  const issues = importIssues("src/x.ts", files);
  assert.equal(issues.length, 1);
  assert.match(issues[0]!, /\{ missing \}.*does not export it/);
});

test("a re-export reads its target like an import: a missing file or name is reported", () => {
  const files = {
    "src/index.ts":
      'export * from "./gone";\nexport { present, missing as renamed } from "./a";\nexport { local };\nconst local = 1;',
    "src/a.ts": "export const present = 1;",
  };
  const issues = importIssues("src/index.ts", files);
  assert.equal(issues.length, 2, issues.join("\n"));
  assert.match(issues[0]!, /"\.\/gone" at line 1, which does not exist/);
  assert.match(issues[1]!, /\{ missing \}.*does not export it/);
  assert.deepEqual(
    importIssues("src/index.ts", { ...files, "src/index.ts": 'export { present } from "./a";' }),
    [],
  );
});

test("a package that is not in package.json is reported", () => {
  const files = {
    "package.json": '{"dependencies":{"react":"^19.0.0"}}',
    "src/x.ts": 'import { z } from "zod";',
  };
  assert.match(
    importIssues("src/x.ts", files)[0]!,
    /"zod" at line \d+, which is not in package.json/,
  );
});

test("an undeclared package imported for its types only is said to reach the type check, not to run", () => {
  const lock = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      "": { name: "app", devDependencies: { "@codemirror/autocomplete": "^6.0.0" } },
      "node_modules/@codemirror/autocomplete": {
        version: "6.18.0",
        dependencies: { "@lezer/common": "^1.0.0" },
      },
      "node_modules/@lezer/common": { version: "1.2.3" },
    },
  });
  const files = (line: string) => ({
    "package.json": '{"devDependencies":{"@codemirror/autocomplete":"^6.0.0"}}',
    "package-lock.json": lock,
    "src/x.ts": line,
  });
  const [types] = importIssues("src/x.ts", files('import type { Tree } from "@lezer/common";'));
  assert.equal(
    types,
    'imports "@lezer/common" at line 1, which is not in package.json. Only its types are imported, and the type check finds them only because "@codemirror/autocomplete" depends on it, so add it to package.json',
  );
  const [values] = importIssues("src/x.ts", files('import { Tree } from "@lezer/common";'));
  assert.match(values!, /\. It runs only because "@codemirror\/autocomplete" depends on it/);
});

test("`export type * from` forwards names like `export *`, and a missing target is reported", () => {
  // TypeScript 5.0's form is past the grammar: read as an alias named `from`, it once made a
  // correct import from the barrel "does not export it", and a missing target went unreported.
  const barrel = 'export type * from "./types";\nexport const x = 1;\n';
  assert.equal(collectExports("src/index.ts", barrel).unknown, true);
  const files = {
    "package.json": "{}",
    "src/types.ts": "export type User = { id: string };\n",
    "src/index.ts": barrel,
    "src/app.ts":
      'import type { User } from "./index";\nimport { x } from "./index";\nexport const u: User | null = x ? null : null;\n',
    "src/broken.ts": 'export type * as T from "./missing";\n',
  };
  assert.deepEqual(importIssues("src/app.ts", files), []);
  assert.deepEqual(importIssues("src/broken.ts", files), [
    'imports "./missing" at line 1, which does not exist in the project',
  ]);
});

test("valid imports produce nothing", () => {
  const files = {
    "package.json": '{"dependencies":{"react":"^19.0.0"}}',
    "tsconfig.json": '{"compilerOptions":{"paths":{"@/*":["./src/*"]}}}',
    "src/x.ts": [
      'import { useState } from "react";',
      'import { present } from "./a";',
      'import { helper } from "@/lib/h";',
      'import type { T } from "./a";',
    ].join("\n"),
    "src/a.ts": "export const present = 1;\nexport type T = string;",
    "src/lib/h.ts": "export function helper() {}",
  };
  assert.deepEqual(importIssues("src/x.ts", files), []);
});

test("stays silent where it cannot be sure", () => {
  // No package.json: bare specifiers are unknowable, not wrong.
  assert.deepEqual(importIssues("src/x.ts", { "src/x.ts": 'import { z } from "zod";' }), []);
  // The target forwards names it never spells.
  assert.deepEqual(
    importIssues("src/x.ts", {
      "src/x.ts": 'import { anything } from "./a";',
      "src/a.ts": 'export * from "./b";',
    }),
    [],
  );
  // A default or namespace import binds a local name, not an exported one.
  assert.deepEqual(
    importIssues("src/x.ts", {
      "src/x.ts": 'import whatever from "./a";\nimport * as ns from "./a";',
      "src/a.ts": "export const present = 1;",
    }),
    [],
  );
  // Non-script targets carry no parseable export set.
  assert.deepEqual(
    importIssues("src/x.ts", {
      "src/x.ts": 'import { anything } from "./data.json";',
      "src/data.json": "{}",
    }),
    [],
  );
});

test("a tsconfig with comments still yields its aliases", () => {
  // Found against the real workspace: a strict parse dropped every alias and
  // reported `@/lib/x` as a missing npm package, on 87 of 238 source files.
  const files = {
    "tsconfig.json":
      '{\n  // the paths\n  "compilerOptions": { "paths": { "@/*": ["./src/*"] } },\n}',
    "src/lib/t.ts": "export const t = 1;",
  };
  assert.deepEqual(readAliases(files), [["@/", "src/"]]);
  assert.deepEqual(resolveSpecifier("src/x.ts", "@/lib/t", files), {
    kind: "file",
    path: "src/lib/t.ts",
  });
});

test("a bundler query suffix is not part of the path", () => {
  const files = { "src/styles.css": "", "src/w.ts": "" };
  assert.deepEqual(resolveSpecifier("src/x.ts", "./styles.css?url", files), {
    kind: "file",
    path: "src/styles.css",
  });
  assert.deepEqual(resolveSpecifier("src/x.ts", "./w?worker", files), {
    kind: "file",
    path: "src/w.ts",
  });
});

test("an undeclared `@/` alias is unknown, never a package", () => {
  // `@scope/name` is an npm scope; a bare `@/…` is a path alias this workspace
  // did not declare, so there is nothing to check it against.
  assert.deepEqual(resolveSpecifier("src/x.ts", "@/lib/anything", {}), { kind: "unknown" });
  assert.deepEqual(
    importIssues("src/x.ts", {
      "package.json": '{"dependencies":{}}',
      "src/x.ts": 'import { a } from "@/lib/anything";',
    }),
    [],
  );
});

test("collectImports reads CommonJS require() of a string, and nothing else called require", () => {
  const src = [
    'const { a } = require("./a");',
    'const b = require("pkg").b;',
    'try { require("optional-dep"); } catch {}',
    'require.resolve("./not-a-load");',
    "const name = './dyn';",
    "require(name);",
    "require(`./template`);",
  ].join("\n");
  const refs = collectImports("src/x.js", src);
  assert.deepEqual(
    refs.map((r) => [r.spec, r.line, r.require, r.guarded ?? false, r.names]),
    [
      ["./a", 1, true, false, []],
      ["pkg", 2, true, false, []],
      ["optional-dep", 3, true, true, []],
    ],
  );
});

test("a require() of a file that does not exist is reported", () => {
  const files = {
    "package.json": JSON.stringify({ name: "x" }),
    "src/notes.js": 'const { parseNote } = require("./parser");\nmodule.exports = {};\n',
    "src/parse.js": "module.exports = { parseNote() {} };\n",
  };
  assert.deepEqual(importIssues("src/notes.js", files), [
    'requires "./parser" at line 1, which does not exist in the project',
  ]);
  files["src/notes.js"] = 'const { parseNote } = require("./parse");\nmodule.exports = {};\n';
  assert.deepEqual(importIssues("src/notes.js", files), []);
});

test("a require() of an undeclared package is reported, a builtin is not", () => {
  const files = {
    "package.json": JSON.stringify({ dependencies: { lodash: "^4.0.0" } }),
    "index.js": [
      'const _ = require("lodash");',
      'const fs = require("node:fs");',
      'const path = require("path");',
      'const left = require("left-pad");',
    ].join("\n"),
  };
  assert.deepEqual(importIssues("index.js", files), [
    'requires "left-pad" at line 4, which is not in package.json',
  ]);
});

test("a require() stays silent where a missing module may be the point, or its names cannot be known", () => {
  const files = {
    "package.json": JSON.stringify({ name: "x" }),
    // An optional dependency and a local config that may not exist, both inside try.
    "a.js": [
      "let watcher;",
      'try { watcher = require("fsevents"); } catch {}',
      'try { module.exports = require("./local-config"); } catch { module.exports = {}; }',
    ].join("\n"),
    // CommonJS exports are not listed, so destructured names are never judged.
    "b.js": 'const { anything, at, all } = require("./c");\n',
    "c.js": "module.exports = makeThings();\n",
  };
  assert.deepEqual(importIssues("a.js", files), []);
  assert.deepEqual(importIssues("b.js", files), []);
});

test('an exported function whose body says from "…" in a string is not a re-export', () => {
  const src = [
    'export * from "./all";',
    'export { a, b as c } from "./named";',
    'export type { T } from "./types";',
    "export function describe(was: string) {",
    '  return `changes the script from "${was}" to "x"`;',
    "}",
    'export const note = \'moved from "./old" to "./new"\';',
  ].join("\n");
  const refs = collectImports("src/x.ts", src);
  assert.deepEqual(
    refs.map((r) => [r.spec, r.names]),
    [
      ["./all", []],
      ["./named", ["a", "b"]],
      ["./types", ["T"]],
    ],
  );
});

test("collectImports reads a file once while its text is the same, and again when it changes", () => {
  const text = 'import { a } from "./a";\n';
  const first = collectImports("src/memo-x.ts", text);
  assert.equal(collectImports("src/memo-x.ts", text), first);
  const changed = collectImports("src/memo-x.ts", 'import { b } from "./b";\n');
  assert.notEqual(changed, first);
  assert.deepEqual(
    changed.map((r) => r.spec),
    ["./b"],
  );
  // The same text at another path is read for that path.
  assert.notEqual(collectImports("src/memo-y.ts", text), first);
});

test("collectExports is kept per path and text too", () => {
  const text = "export const x = 1;\n";
  assert.equal(collectExports("src/memo-e.ts", text), collectExports("src/memo-e.ts", text));
  assert.ok(collectExports("src/memo-e.ts", "export const y = 2;\n").names.has("y"));
});

// From a study of 83 real pull requests opened by AI agents: each of these was reported, wrongly.

test("an ESM import of the compiled name finds the TypeScript source", () => {
  const files = {
    "package.json": "{}",
    "src/a.ts": "export const a = 1;\n",
    "src/b.tsx": "export const B = 1;\n",
    "src/c.mts": "export const c = 1;\n",
    "src/types.d.ts": "export type T = 1;\n",
    "src/x.ts": [
      'import { a } from "./a.js";',
      'import { B } from "./b.js";',
      'import { c } from "./c.mjs";',
      'import type { T } from "./types.js";',
    ].join("\n"),
  };
  assert.deepEqual(importIssues("src/x.ts", files), []);
  assert.deepEqual(resolveSpecifier("src/x.ts", "./a.js", files), {
    kind: "file",
    path: "src/a.ts",
  });
  // A real `.js` file wins over a guess, and a name that is nowhere is still missing.
  assert.deepEqual(resolveSpecifier("src/x.ts", "./a.js", { ...files, "src/a.js": "" }), {
    kind: "file",
    path: "src/a.js",
  });
  assert.deepEqual(
    importIssues("src/y.ts", { ...files, "src/y.ts": 'import { z } from "./z.js";' }),
    ['imports "./z.js" at line 1, which does not exist in the project'],
  );
  // The name check still reads the source it found.
  assert.deepEqual(
    importIssues("src/y.ts", { ...files, "src/y.ts": 'import { nope } from "./a.js";' }),
    ['imports { nope } from "./a.js" at line 1, which does not export it'],
  );
});

test("a built-in's own entry points and a package's # imports are not packages", () => {
  const files = {
    "package.json": "{}",
    "src/x.ts": [
      'import { readFile } from "fs/promises";',
      'import { ReadableStream } from "stream/web";',
      'import { helper } from "#test/helpers";',
    ].join("\n"),
  };
  assert.deepEqual(importIssues("src/x.ts", files), []);
});

test("a package that comes with its types counts as declared: vscode, a scoped one", () => {
  const src = 'import * as vscode from "vscode";\nimport { a } from "@scope/lib";\n';
  const declared = {
    "package.json": JSON.stringify({
      devDependencies: { "@types/vscode": "^1", "@types/scope__lib": "^1" },
    }),
    "src/x.ts": src,
  };
  assert.deepEqual(importIssues("src/x.ts", declared), []);
  assert.deepEqual(importIssues("src/x.ts", { ...declared, "package.json": "{}" }), [
    'imports "vscode" at line 1, which is not in package.json',
    'imports "@scope/lib" at line 2, which is not in package.json',
  ]);
});

test("in a monorepo, a package declared anywhere in it, or one of its own packages, is not missing", () => {
  const files = {
    "package.json": JSON.stringify({ private: true, devDependencies: { vitest: "^3" } }),
    "packages/core/package.json": JSON.stringify({ name: "@acme/core" }),
    "packages/server/package.json": JSON.stringify({
      name: "@acme/server",
      dependencies: { "@acme/core": "workspace:^", zod: "^3" },
    }),
    "packages/server/src/x.test.ts": [
      'import { test } from "vitest";', // hoisted from the root
      'import { z } from "zod";', // its own package.json
      'import { core } from "@acme/core";', // a workspace package
      'import { me } from "@acme/server";', // itself, by name
    ].join("\n"),
  };
  assert.deepEqual(importIssues("packages/server/src/x.test.ts", files), []);
  // A package no package.json in the project names is still reported.
  const typo = { ...files, "packages/server/src/y.ts": 'import x from "lodsh";' };
  assert.deepEqual(importIssues("packages/server/src/y.ts", typo), [
    'imports "lodsh" at line 1, which is not in package.json',
  ]);
});

test("a package checked on its own: packages declared above it and imports that climb out of it are not judged", () => {
  const files = {
    "package.json": JSON.stringify({ name: "@acme/web", dependencies: { react: "^19" } }),
    "src/x.ts": 'import { test } from "vitest";\nimport { loc } from "../../locations";\n',
  };
  assert.deepEqual(importIssues("src/x.ts", files), [
    'imports "vitest" at line 1, which is not in package.json',
  ]);
  assert.deepEqual(importIssues("src/x.ts", files, ["vitest"]), []);
  assert.deepEqual(resolveSpecifier("src/x.ts", "../../locations", files), { kind: "unknown" });
  // Climbing inside the project is still resolved.
  assert.deepEqual(resolveSpecifier("src/a/x.ts", "../../locations", files), {
    kind: "missing",
    path: "locations",
  });
});

test("an export list with inline type names still lists every name", () => {
  const index = [
    "export {",
    "  type RunnableFunc,",
    "  type RunnableLike,",
    "  Runnable,",
    "  RunnableLambda,",
    "  type RunnableToolLikeArgs,",
    '} from "./base.js";',
    'export { type RouterInput, RouterRunnable as Router } from "./router.js";',
  ].join("\n");
  const exported = collectExports("src/runnables/index.ts", index);
  for (const name of [
    "RunnableFunc",
    "Runnable",
    "RunnableLambda",
    "RunnableToolLikeArgs",
    "RouterInput",
    "Router",
  ])
    assert.ok(exported.names.has(name), name);
  const files = {
    "package.json": "{}",
    "src/runnables/index.ts": index,
    "src/x.ts": 'import { RunnableLambda } from "./runnables/index.js";',
  };
  assert.deepEqual(importIssues("src/x.ts", files), []);
});

// Synthetic projects. The PR references identify the regressions they exercise.
test("a path alias relative to baseUrl finds TypeScript through a .js import", () => {
  // codemie-ai/codemie-code#915
  const files = {
    "tsconfig.json": JSON.stringify({
      compilerOptions: { baseUrl: "./work", paths: { "~/*": ["./*"] } },
    }),
    "work/labels/price.ts": "export const currency = 'NOK';",
  };
  const page = "work/views/order.ts";
  assert.deepEqual(readAliases(files), [["~/", "work/"]]);
  assert.deepEqual(resolveSpecifier(page, "~/labels/price.js", files), {
    kind: "file",
    path: "work/labels/price.ts",
  });
  assert.deepEqual(resolveSpecifier(page, "~/labels/stock.js", files), {
    kind: "missing",
    path: "work/labels/stock.js",
  });
});

test("a nested package resolves local data through its own baseUrl before looking for dependencies", () => {
  // Official-MoonDao/MoonDAO#1913
  const page = "market/views/cart.ts";
  const product = "market/catalog/tea.json";
  const local = "catalog/tea.json";
  const files = {
    "package.json": "{}",
    "tsconfig.json": '{"compilerOptions":{"baseUrl":"."}}',
    "market/tsconfig.json":
      '{\n  // package paths\n  "compilerOptions": { "baseUrl": "./", "paths": { "@views/*": ["views/*"] } },\n}',
    "market/package.json": '{"dependencies":{"zod":"^3"}}',
    "market/views/panel.ts": "export const panel = 'Cart';",
    [page]: `import tea from "${local}";\nimport { z } from "zod";\nimport { panel } from "@views/panel";`,
  };
  const stocked = { ...files, [product]: '{"price":90}' };
  assert.deepEqual(readAliases(stocked, page), [["@views/", "market/views/"]]);
  assert.deepEqual(resolveSpecifier(page, local, stocked), { kind: "file", path: product });
  assert.deepEqual(resolveSpecifier(page, "zod", stocked), { kind: "external", pkg: "zod" });
  assert.deepEqual(resolveSpecifier(page, "@views/panel", stocked), {
    kind: "file",
    path: "market/views/panel.ts",
  });
  assert.deepEqual(importIssues(page, stocked), []);
  assert.match(importIssues(page, files).join("\n"), /"catalog" .* not in package\.json/);
});

test("a JavaScript module can declare an exported type in a sibling declaration file", () => {
  // jefersonreinert/bklit-ui#132
  const page = "store/register.ts";
  for (const spec of ["./generated/till", "./generated/till.js"]) {
    const runtime = {
      [page]: `import { scan, type Receipt } from "${spec}";`,
      "store/generated/till.js": "export function scan() { return 42; }",
    };
    assert.deepEqual(
      importIssues(page, {
        ...runtime,
        "store/generated/till.d.ts": "export type Receipt = { total: number };",
      }),
      [],
      spec,
    );
    assert.match(importIssues(page, runtime).join("\n"), /Receipt.*does not export it/, spec);
  }
});

test("missing build products are left unjudged while missing source files are reported", () => {
  // kerbaras/deckpress#192 and JesusFilm/core#10664
  const page = "shop/invoice.ts";
  const files = {
    [page]: 'import "../dist/print.js";\nimport "./__generated__/rates/table";',
  };
  for (const spec of ["../dist/print.js", "./__generated__/rates/table"]) {
    assert.deepEqual(resolveSpecifier(page, spec, files), { kind: "unknown" }, spec);
  }
  assert.deepEqual(importIssues(page, files), []);
  assert.deepEqual(resolveSpecifier(page, "./print.js", files), {
    kind: "missing",
    path: "shop/print.js",
  });
  assert.deepEqual(resolveSpecifier("shop/__generated__/daily/ledger.ts", "./daily-total.js", {}), {
    kind: "unknown",
  });
});

test("an Nx app inherits exact and wildcard aliases and tries the longest prefix first", () => {
  // JesusFilm/core — inherited paths in a workspace app.
  const page = "apps/till/src/receipt.tsx";
  const config = "apps/till/tsconfig.json";
  const files = {
    [config]: JSON.stringify({
      extends: "../../tsconfig.base.json",
      compilerOptions: { strict: false },
    }),
    "tsconfig.base.json": `{
      // shared paths
      "compilerOptions": {
        "baseUrl": ".",
        "paths": {
          "@shop/*": ["packages/general/*"],
          "@shop/ui/*": ["packages/widgets/*"],
          "@shop/ui/total": ["packages/cost"],
        },
      },
    }`,
    "packages/cost/index.ts": "export const total = 42;",
    "packages/widgets/label.ts": "export const label = 'Total';",
    [page]: [
      'import { total } from "@shop/ui/total";',
      'import { label } from "@shop/ui/label";',
      'import "@shop/no-stock";',
    ].join("\n"),
  };
  assert.deepEqual(readAliases(files, page), [
    ["@shop/ui/", "packages/widgets/"],
    ["@shop/", "packages/general/"],
  ]);
  assert.deepEqual(resolveSpecifier(page, "@shop/ui/total", files), {
    kind: "file",
    path: "packages/cost/index.ts",
  });
  assert.deepEqual(importIssues(page, files), [
    'imports "@shop/no-stock" at line 3, which does not exist in the project',
  ]);
  const external = { ...files, [config]: '{"extends":"@tsconfig/node20/tsconfig.json"}' };
  assert.deepEqual(readAliases(external, page), []);
});

test("a tsconfig is read again when one that it extends has changed", () => {
  const paths = (value: object) => JSON.stringify({ compilerOptions: { paths: value } });
  const files: Record<string, string> = {
    "tsconfig.json": JSON.stringify({ extends: "./tsconfig.base.json" }),
    "tsconfig.base.json": paths({ "@/*": ["./src/*"] }),
  };
  assert.deepEqual(readAliases(files), [["@/", "src/"]]);
  files["tsconfig.base.json"] = paths({ "~/*": ["./app/*"] });
  assert.deepEqual(readAliases(files), [["~/", "app/"]]);
  delete files["tsconfig.base.json"];
  assert.deepEqual(readAliases(files), []);
});

test("long files are read quickly: many imports, long lists, a list without an end", () => {
  const count = 12_000;
  const lines = Array.from({ length: count }, (_, i) => `import { a${i} } from "./m";\n`);
  const files = { "a.ts": lines.join(""), "m.ts": "export const z = 1;\n" };
  const refs = quickly(() => collectImports("a.ts", files["a.ts"]));
  assert.equal(refs.length, count);
  assert.deepEqual(refs.at(-1), { spec: "./m", names: [`a${count - 1}`], line: count });
  const issues = quickly(() => importIssues("a.ts", files));
  assert.equal(issues.length, 4);
  assert.equal(issues[3], 'imports { a3 } from "./m" at line 4, which does not export it');

  const names = Array.from({ length: 30_000 }, (_, i) => `b${i}`);
  const listed = quickly(() => collectExports("b.ts", `export { ${names.join(", ")} };\n`));
  assert.deepEqual([...listed.names], names);
  quickly(() => collectExports("c.ts", "export { ".repeat(40_000)));
});
