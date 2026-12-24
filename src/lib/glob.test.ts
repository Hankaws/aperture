import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_GLOB, readGlob, type GlobOptions } from "./glob.ts";
import { quickly } from "./test-helpers.ts";

/** Which of `paths` the glob takes. */
const taken = (glob: string, paths: string[], options?: GlobOptions) => {
  const read = readGlob(glob, options);
  return paths.filter((path) => read.test(path));
};

test("*, ** and ? as every reader takes them", () => {
  assert.deepEqual(taken("src/*.ts", ["src/a.ts", "src/.ts", "src/a/b.ts", "src/a.tsx"]), [
    "src/a.ts",
    "src/.ts",
  ]);
  assert.deepEqual(taken("src/**", ["src/", "src/a/b.ts", "src"]), ["src/", "src/a/b.ts"]);
  assert.deepEqual(taken("a?c", ["abc", "ac", "a/c", "abbc"]), ["abc"]);
  // Everything else is itself, and the whole path counts.
  assert.deepEqual(taken("a.b+(c)", ["a.b+(c)", "axb+(c)", "a.b+(c)d"]), ["a.b+(c)"]);
  assert.deepEqual(taken("", ["", "a"]), [""]);
});

test("**/ stands for folders, and for none where the reader says so", () => {
  const paths = ["a.ts", "x/a.ts", "x/y/a.ts", "xa.ts"];
  assert.deepEqual(taken("**/a.ts", paths, { noFolder: true }), ["a.ts", "x/a.ts", "x/y/a.ts"]);
  assert.deepEqual(taken("**/a.ts", paths), ["x/a.ts", "x/y/a.ts"]);
  assert.deepEqual(
    taken("src/**/t/*.ts", ["src/t/a.ts", "src/x/y/t/a.ts", "src/xt/a.ts"], { noFolder: true }),
    ["src/t/a.ts", "src/x/y/t/a.ts"],
  );
});

test("braces, classes and groups only where they are asked for", () => {
  const paths = ["a.ts", "a.tsx", "a.js", "a.mjs", "a.{ts,js}"];
  assert.deepEqual(taken("a.{ts,js}", paths), ["a.{ts,js}"]);
  assert.deepEqual(taken("a.{ts,js}", paths, { braces: true }), ["a.ts", "a.js"]);
  assert.deepEqual(taken("a.?(m)[jt]s?(x)", paths, { extended: true }), [
    "a.ts",
    "a.tsx",
    "a.js",
    "a.mjs",
  ]);
  const extended = { extended: true };
  assert.deepEqual(taken("+(a|bc)", ["", "a", "abc", "bca", "b"], extended), ["a", "abc", "bca"]);
  assert.deepEqual(taken("*(ab)c", ["c", "abc", "ababc", "ac"], extended), ["c", "abc", "ababc"]);
  assert.deepEqual(taken("@(a|b).ts", ["a.ts", "b.ts", "ab.ts", ".ts"], extended), [
    "a.ts",
    "b.ts",
  ]);
  assert.deepEqual(taken("[!a-c]", ["a", "c", "d", "-"], extended), ["d", "-"]);
  // An opening bracket that nothing closes is only itself.
  assert.deepEqual(taken("a[b", ["a[b", "ab"], extended), ["a[b"]);
  assert.deepEqual(taken("a{b", ["a{b", "ab"], { braces: true }), ["a{b"]);
});

test("a glob with many stars takes no longer than one with few", () => {
  const long = `${"a".repeat(2_000)}/${"b/".repeat(500)}`;
  const every = { noFolder: true, braces: true, extended: true };
  for (const glob of [
    `${"*a".repeat(100)}c`,
    `${"**a".repeat(100)}c`,
    `${"**/".repeat(100)}c`,
    `${"+(*|a)".repeat(100)}c`,
    `${"{*,a}".repeat(100)}c`,
  ])
    assert.equal(
      quickly(() => readGlob(glob, every).test(long)),
      false,
    );
  assert.equal(
    quickly(() => readGlob(`${"*a".repeat(100)}/**`, every).test(long)),
    true,
  );
});

test("a glob longer than any that a person writes matches nothing", () => {
  assert.equal(readGlob("a".repeat(MAX_GLOB)).test("a".repeat(MAX_GLOB)), true);
  assert.equal(readGlob(`${"*".repeat(MAX_GLOB)}*`).test("a"), false);
});
