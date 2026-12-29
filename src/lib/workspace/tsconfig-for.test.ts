import assert from "node:assert/strict";
import { test } from "node:test";
import ts from "typescript";
import { PackagedCompilerFixture } from "./packaged-compiler-fixture.ts";
import { quickly } from "../test-helpers.ts";
import { configFor, configIncludes, configIncludesPath } from "./tsconfig-for.ts";

const json = (value: unknown) => JSON.stringify(value);

test("a Vite solution config hands each file to the referenced config that includes it", () => {
  const files = {
    "tsconfig.json": json({
      files: [],
      references: [{ path: "./tsconfig.app.json" }, { path: "./tsconfig.node.json" }],
    }),
    "tsconfig.app.json": json({ include: ["src"] }),
    "tsconfig.node.json": json({ include: ["vite.config.ts"] }),
    "src/main.tsx": "",
    "vite.config.ts": "",
    "scripts/seed.ts": "",
  };
  assert.equal(configFor(ts, files, "src/main.tsx"), "tsconfig.app.json");
  assert.equal(configFor(ts, files, "vite.config.ts"), "tsconfig.node.json");
  // Included by neither: the solution config itself, as before.
  assert.equal(configFor(ts, files, "scripts/seed.ts"), "tsconfig.json");
});

test("a file in a monorepo package uses the nearest tsconfig above it", () => {
  const files = {
    "tsconfig.json": json({ compilerOptions: {} }),
    "apps/web/tsconfig.json": json({ include: ["src"] }),
    "apps/web/src/app.tsx": "",
    "packages/util/index.ts": "",
  };
  assert.equal(configFor(ts, files, "apps/web/src/app.tsx"), "apps/web/tsconfig.json");
  assert.equal(configFor(ts, files, "packages/util/index.ts"), "tsconfig.json");
  assert.equal(configFor(ts, { "a.ts": "" }, "a.ts"), null);
});

test("include, exclude and files are read as tsc reads them", () => {
  assert.ok(configIncludes({}, "tsconfig.json", "src/a.ts"));
  assert.ok(!configIncludes({}, "tsconfig.json", "node_modules/x/index.d.ts"));
  assert.ok(configIncludes({ include: ["src/**/*"] }, "tsconfig.json", "src/deep/a.ts"));
  assert.ok(!configIncludes({ include: ["src/*.ts"] }, "tsconfig.json", "src/deep/a.ts"));
  assert.ok(
    !configIncludes(
      { include: ["src"], exclude: ["src/**/*.test.ts"] },
      "tsconfig.json",
      "src/a.test.ts",
    ),
  );
  assert.ok(configIncludes({ files: ["main.ts"] }, "pkg/tsconfig.json", "pkg/main.ts"));
  assert.ok(!configIncludes({ files: ["main.ts"] }, "pkg/tsconfig.json", "pkg/other.ts"));
  assert.ok(!configIncludes({ include: ["src"] }, "pkg/tsconfig.json", "other/src/a.ts"));
});

test("a pattern with many stars is read as fast as any other", () => {
  const path = `src/${"a/".repeat(100)}b.ts`;
  const include = [`${"**/a*/".repeat(40)}c.ts`, `src/${"*a".repeat(60)}`, "src/**/b.ts"];
  assert.ok(quickly(() => configIncludes({ include }, "tsconfig.json", path)));
  const exclude = [`${"**/*".repeat(60)}!`];
  assert.ok(quickly(() => configIncludes({ include, exclude }, "tsconfig.json", path)));
});

test("configIncludesPath respects a package tsconfig include/exclude scope", () => {
  const files = {
    "packages/review/tsconfig.json": json({
      compilerOptions: { strict: true },
      include: ["src"],
    }),
    "packages/review/src/index.ts": "export const x = 1;",
    "packages/review/test/merge-seats.test.ts": "const f = (d) => d;",
  };
  assert.equal(
    configIncludesPath(ts, files, "packages/review/tsconfig.json", "packages/review/src/index.ts"),
    true,
  );
  assert.equal(
    configIncludesPath(
      ts,
      files,
      "packages/review/tsconfig.json",
      "packages/review/test/merge-seats.test.ts",
    ),
    false,
  );
});

test("packaged TypeScript 6 and 7 checks read JSONC configs and preserve their include scope", async () => {
  await PackagedCompilerFixture.run((compilerFor) => {
    const files = {
      "tsconfig.json": `{
        // Solution config
        "files": [],
        "references": [{ "path": "./tsconfig.app.json" }],
      }`,
      "tsconfig.app.json": '{ "include": ["src"], "exclude": ["src/**/*.excluded.ts"], }',
      "src/main.ts": "export const value = 1;",
      "src/old.excluded.ts": "",
    };
    assert.match(compilerFor(5).version, /^5\.9\./);
    for (const major of [6, 7]) {
      const compiler = compilerFor(major);
      assert.match(compiler.version, /^6\.0\./);
      assert.equal(configFor(compiler.ts, files, "src/main.ts"), "tsconfig.app.json");
      assert.equal(
        configIncludesPath(compiler.ts, files, "tsconfig.app.json", "src/main.ts"),
        true,
      );
      assert.equal(
        configIncludesPath(compiler.ts, files, "tsconfig.app.json", "src/old.excluded.ts"),
        false,
      );
    }
  });
});
