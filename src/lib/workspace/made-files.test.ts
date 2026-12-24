import assert from "node:assert/strict";
import { test } from "node:test";
import { quickly } from "../test-helpers.ts";
import { gitignoredBy, gitignoredImport } from "./made-files.ts";

test("a .gitignore entry leaves out a name at any depth, or a path from its folder", () => {
  const files = {
    ".gitignore": [
      "# made by the build",
      "",
      "node_modules",
      "*.log",
      "/out/",
      "src/gen/*.ts",
      "docs/**/draft",
      "!keep.log",
    ].join("\n"),
    "hosting/.gitignore": ".open-next\r\nlocal/*\r\n",
  };
  const by = (path: string) => gitignoredBy(path, files);
  assert.equal(by("a/node_modules/x/index.js"), "node_modules");
  assert.equal(by("deep/er/error.log"), "*.log");
  assert.equal(by("deep/keep.log"), null);
  assert.equal(by("out/index.html"), "/out/");
  assert.equal(by("web/out/index.html"), null);
  assert.equal(by("src/gen/client.ts"), "src/gen/*.ts");
  // A folder that is left out takes everything in it along.
  assert.equal(by("src/gen/client.ts/x"), "src/gen/*.ts");
  assert.equal(by("src/gen/deep/client.ts"), null);
  assert.equal(by("docs/a/b/draft/c.md"), "docs/**/draft");
  assert.equal(by("hosting/.open-next/worker.js"), ".open-next");
  assert.equal(by("hosting/local/a"), "local/*");
  assert.equal(by(".open-next/worker.js"), null);
  assert.equal(by("src/app.ts"), null);
});

test("an import is written without its ending", () => {
  const files = { ".gitignore": "src/i18n/declaration.ts\ngenerated/**/index.js\n" };
  assert.equal(gitignoredImport("src/i18n/declaration", files), "src/i18n/declaration.ts");
  assert.equal(gitignoredImport("generated/a/client", files), "generated/**/index.js");
  assert.equal(gitignoredImport("src/other", files), null);
});

test("a changed .gitignore in the same project is read afresh", () => {
  const files: Record<string, string> = { ".gitignore": "a.ts" };
  assert.equal(gitignoredBy("a.ts", files), "a.ts");
  files[".gitignore"] = "b.ts";
  assert.equal(gitignoredBy("a.ts", files), null);
  assert.equal(gitignoredBy("b.ts", files), "b.ts");
});

test("thousands of entries with many stars, asked about again and again, hold nothing up", () => {
  const folders = Array.from({ length: 60 }, (_, i) => "a/".repeat(i));
  const lines = Array.from({ length: 1_500 }, (_, i) => `${"**a*/".repeat(12)}${i}`).join("\n");
  const files = Object.fromEntries(folders.map((dir) => [`${dir}.gitignore`, `${lines}${dir}`]));
  quickly(() => {
    for (let i = 0; i < 200; i++) gitignoredImport(`${"a/".repeat(60)}${i}`, files);
  }, 10_000);
  // The next project has all its time again.
  assert.equal(gitignoredBy("a.log", { ".gitignore": "*.log" }), "*.log");
});
