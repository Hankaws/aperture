import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CompilerModules,
  bundledCompiler,
  compilerAt,
  compilerFor,
  declaredMajor,
  majorOf,
  projectTypeScriptMajor,
  projectTypeScriptMajorAt,
} from "./compiler.ts";

test("a version or range reads as its major; tags read as today's 7; links read as unknown", () => {
  assert.equal(majorOf("^6.0.3"), 6);
  assert.equal(majorOf("~5.9.3"), 5);
  assert.equal(majorOf(">=5.4 <7"), 5);
  assert.equal(majorOf("7.0.2"), 7);
  assert.equal(majorOf("latest"), 7);
  assert.equal(majorOf("*"), 7);
  assert.equal(majorOf("npm:typescript@6.0.3"), 6);
  assert.equal(majorOf("workspace:*"), null);
  assert.equal(majorOf("catalog:"), null);
});

test("package.json's TypeScript is read from devDependencies, dependencies or peerDependencies", () => {
  assert.equal(declaredMajor(JSON.stringify({ devDependencies: { typescript: "^6.0.3" } })), 6);
  assert.equal(declaredMajor(JSON.stringify({ dependencies: { typescript: "5.9.3" } })), 5);
  assert.equal(declaredMajor(JSON.stringify({ peerDependencies: { typescript: ">=7" } })), 7);
  assert.equal(declaredMajor(JSON.stringify({ devDependencies: { vite: "7.0.0" } })), null);
  assert.equal(declaredMajor("{ not json"), null);
  assert.equal(declaredMajor(undefined), null);
});

test("the installed TypeScript decides first; else the highest any package.json asks for", () => {
  const dir = mkdtempSync(join(tmpdir(), "compiler-"));
  try {
    const files = {
      "package.json": JSON.stringify({ devDependencies: { typescript: "^5.9.3" } }),
      "apps/web/package.json": JSON.stringify({ devDependencies: { typescript: "^6.0.3" } }),
      "node_modules/x/package.json": JSON.stringify({ devDependencies: { typescript: "^8" } }),
    };
    assert.equal(projectTypeScriptMajor(dir, files), 6);
    assert.equal(projectTypeScriptMajor(dir, { "src/a.ts": "" }), null);
    mkdirSync(join(dir, "node_modules", "typescript"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules", "typescript", "package.json"),
      JSON.stringify({ name: "typescript", version: "5.8.2" }),
    );
    assert.equal(projectTypeScriptMajor(dir, files), 5);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a project on TypeScript 6 or 7 gets 6.0, with 6.0's libraries; any other the bundled 5.9", () => {
  const five = bundledCompiler();
  assert.match(five.version, /^5\.9\./);
  for (const major of [null, 4, 5]) assert.equal(compilerFor(major), five);
  const six = compilerFor(6);
  assert.match(six.version, /^6\.0\./);
  assert.equal(compilerFor(7), six);
  // 6.0's DOM library makes NodeListOf iterable without DOM.Iterable; 5.9's does not.
  const iterable = /interface NodeListOf<TNode extends Node> \{\s*\[Symbol\.iterator\]\(\)/;
  assert.match(six.readLib("lib.dom.d.ts") ?? "", iterable);
  assert.doesNotMatch(five.readLib("lib.dom.d.ts") ?? "", iterable);
});

test("on disk, the package.json files are found below the checkout, outside node_modules and dot folders", () => {
  const dir = mkdtempSync(join(tmpdir(), "compiler-at-"));
  const write = (path: string, text: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  try {
    assert.equal(projectTypeScriptMajorAt(dir), null);
    write("package.json", JSON.stringify({ name: "root" }));
    write("node_modules/x/package.json", JSON.stringify({ devDependencies: { typescript: "^7" } }));
    write(".cache/package.json", JSON.stringify({ devDependencies: { typescript: "^7" } }));
    assert.equal(projectTypeScriptMajorAt(dir), null);
    write("apps/web/package.json", JSON.stringify({ devDependencies: { typescript: "^6.0.3" } }));
    assert.equal(projectTypeScriptMajorAt(dir), 6);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Aperture Bot's questions about a checkout use the compiler its checks would", () => {
  const dir = mkdtempSync(join(tmpdir(), "compiler-bot-"));
  try {
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ devDependencies: { typescript: "^6.0.3" } }),
    );
    assert.match(compilerAt(dir).version, /^6\.0\./);
    // The reviewer has only the diff, no checkout: the bundled 5.9.
    assert.equal(compilerAt(undefined), bundledCompiler());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("compiler modules are unwrapped only when they provide the compiler APIs", () => {
  const compiler = bundledCompiler().ts;
  assert.equal(CompilerModules.resolve(compiler), compiler);
  assert.equal(CompilerModules.resolve({ default: compiler }), compiler);
  assert.equal(CompilerModules.resolve({ default: { default: compiler } }), compiler);
  // A compiler that is itself usable wins over an unusable default property.
  const withDefault = { ...compiler, default: {} };
  assert.equal(CompilerModules.resolve(withDefault), withDefault);
  assert.equal(CompilerModules.resolve({}), null);
  assert.equal(CompilerModules.resolve({ version: "7.0.2" }), null);
  assert.equal(CompilerModules.resolve(null), null);
  const cyclic: { default?: unknown } = {};
  cyclic.default = cyclic;
  assert.equal(CompilerModules.resolve(cyclic), null);
  assert.ok(CompilerModules.resolve(compilerFor(7).ts));
});
