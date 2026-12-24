// `npm test` runs under bare node, which does not resolve the `@/` alias. A
// module that a test reaches through relative imports must not import `@/`
// at runtime (type-only imports are erased and fine). tsc passes either way,
// so without this a mistake surfaces as a cryptic ERR_MODULE_NOT_FOUND from
// whichever test happens to reach the module first.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TEST_ROOTS = ["src", "packages", "scripts"];
const SKIP = new Set(["node_modules", "dist", ".git", ".output", ".vercel"]);

// Static `import … from "x"`, `export … from "x"` and `import "x"`.
const STATIC_IMPORT = /^[ \t]*(import|export)(\s+type\b)?(?:[^'";]*?\bfrom)?\s*["']([^"']+)["']/gm;

export function staticImports(source) {
  const found = [];
  for (const m of source.matchAll(STATIC_IMPORT)) {
    found.push({ specifier: m[3], typeOnly: Boolean(m[2]) });
  }
  return found;
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** A file as the repository names it: from its root, with `/` on Windows too. */
const named = (root, file) => relative(root, file).split(sep).join("/");

/** Every `@/` runtime import in a module a test reaches, with the test that reaches it. */
export function findAliasImports(root = ROOT) {
  const tests = TEST_ROOTS.flatMap((d) =>
    existsSync(join(root, d)) ? walk(join(root, d)) : [],
  ).filter((f) => /\.test\.(ts|mjs)$/.test(f));
  const reachedBy = new Map();
  const queue = tests.map((t) => [t, t]);
  while (queue.length) {
    const [file, test] = queue.pop();
    if (reachedBy.has(file)) continue;
    reachedBy.set(file, test);
    if (!/\.(ts|mjs)$/.test(file) || !existsSync(file)) continue;
    for (const { specifier, typeOnly } of staticImports(readFileSync(file, "utf8"))) {
      if (typeOnly || !specifier.startsWith(".")) continue;
      queue.push([resolve(dirname(file), specifier), test]);
    }
  }
  const problems = [];
  for (const [file, test] of reachedBy) {
    if (!existsSync(file) || !/\.(ts|mjs)$/.test(file)) continue;
    for (const { specifier, typeOnly } of staticImports(readFileSync(file, "utf8"))) {
      if (!typeOnly && specifier.startsWith("@/")) {
        problems.push({
          file: named(root, file),
          specifier,
          test: named(root, test),
        });
      }
    }
  }
  return problems.sort((a, b) => a.file.localeCompare(b.file));
}

export function explain({ file, specifier, test }) {
  return (
    `${file} imports "${specifier}" but ${test} reaches it, and npm test runs under bare node, ` +
    `which cannot resolve "@/". Use a relative path with the .ts extension ` +
    `(for example "../billing/plans.ts"), or \`import type\` if it only needs types.`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ? resolve(process.argv[2]) : ROOT;
  const problems = findAliasImports(root);
  for (const p of problems) console.error(explain(p));
  process.exit(problems.length ? 1 : 0);
}
