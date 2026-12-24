/**
 * What pnpm's and Yarn's lockfiles say about a package the project imports without declaring:
 * which declared package depends on it, and whether that install puts it where the import looks.
 *
 * npm and Yarn 1 hoist a dependency's dependencies to the top `node_modules`, so such an import
 * runs, until a release drops it. pnpm keeps each package's dependencies to that package, and
 * Yarn's Plug'n'Play lets only a package's dependents reach it, so there it fails unless the
 * project's settings hoist. Read line by line: the lockfiles are YAML (pnpm, Yarn 2 and later) or
 * Yarn 1's own format, and only the dependency lists matter here.
 */
import { INDENT } from "./syntax-check.ts";

/** Where an undeclared package is, for an import in the project. */
export type Reach =
  /** Installed where the import looks, because `through` depends on it. */
  | { kind: "runs"; through: string; manager: string }
  /** Installed only for `through`: this import cannot find it. */
  | { kind: "kept-out"; through: string; manager: "pnpm" | "Yarn" };

const unquote = (text: string) => text.trim().replace(/^['"]|['"]$/g, "");

/** A package's name from a lockfile key such as `@expo/vector-icons@14.0.2(react@18)` or `/expo@51.0.28`. */
function nameOf(key: string): string {
  const spec = unquote(key).replace(/^\//, "");
  const at = spec.indexOf("@", 1);
  return at === -1 ? spec : spec.slice(0, at);
}

/**
 * The blocks of an indented lockfile under one top-level section (`packages:`, `snapshots:`), or
 * at the top level when `section` is null (Yarn): each key with the lines indented under it.
 */
function blocks(text: string, section: string | null): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const lines = text.split(/\r?\n/);
  let inSection = section === null;
  let keyIndent = section === null ? 0 : -1;
  let current: string[] | null = null;
  for (const line of lines) {
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;
    if (section !== null && indent === 0) {
      inSection = line.trimEnd() === `${section}:`;
      current = null;
      keyIndent = -1;
      continue;
    }
    if (!inSection) continue;
    if (keyIndent === -1) keyIndent = indent;
    if (indent === keyIndent && line.trimEnd().endsWith(":")) {
      current = [];
      for (const key of line.trim().slice(0, -1).split(/,\s*/)) out.set(unquote(key), current);
      continue;
    }
    if (indent > keyIndent && current) current.push(line);
  }
  return out;
}

/** The names a block lists under `dependencies:` or `optionalDependencies:`. */
function dependenciesIn(lines: string[]): Set<string> {
  const names = new Set<string>();
  let listIndent = -1;
  for (const line of lines) {
    const indent = line.length - line.trimStart().length;
    const trimmed = line.trim();
    if (/^(dependencies|optionalDependencies):$/.test(trimmed)) {
      listIndent = indent;
      continue;
    }
    if (listIndent === -1) continue;
    if (indent <= listIndent) {
      listIndent = -1;
      continue;
    }
    // `'@expo/vector-icons': 14.0.2` (YAML) or `"@expo/vector-icons" "^14.0.0"` (Yarn 1).
    const name = /^("[^"]+"|'[^']+'|[^\s:"']+)/.exec(trimmed)?.[1];
    if (name) names.add(unquote(name));
  }
  return names;
}

/** The first declared package whose lockfile blocks list `pkg` as a dependency. */
function dependentOf(
  found: Map<string, string[]>,
  pkg: string,
  declared: Iterable<string>,
): string | null {
  // Several keys can share one block: `"a@^1.0.0", "a@^1.2.0":`.
  const byName = new Map<string, Set<string[]>>();
  for (const [key, lines] of found) {
    const name = nameOf(key);
    byName.set(name, (byName.get(name) ?? new Set()).add(lines));
  }
  for (const name of declared) {
    if (name === pkg) continue;
    if ([...(byName.get(name) ?? [])].some((lines) => dependenciesIn(lines).has(pkg))) return name;
  }
  return null;
}

const HOIST_ALL = [
  new RegExp(String.raw`^${INDENT}(node-linker\s*=\s*hoisted|nodeLinker:\s*['"]?hoisted)`, "m"),
  new RegExp(String.raw`^${INDENT}(shamefully-hoist\s*=\s*true|shamefullyHoist:\s*true)`, "m"),
];
const HOIST_SOME = new RegExp(`^${INDENT}(public-hoist-pattern|publicHoistPattern)`, "m");

/** pnpm's settings that hoist everything to the top, in `.npmrc` or `pnpm-workspace.yaml`. */
function pnpmHoists(npmrc: string, workspace: string): "all" | "some" | "none" {
  const settings = `${npmrc}\n${workspace}`;
  if (HOIST_ALL.some((pattern) => pattern.test(settings))) return "all";
  // A pattern of its own may hoist this package; what it matches is not worked out here.
  return HOIST_SOME.test(settings) ? "some" : "none";
}

/**
 * The reach of `pkg`, undeclared, by a pnpm lockfile (`pnpm-lock.yaml` text, with the `.npmrc` and
 * `pnpm-workspace.yaml` beside it). Null when no declared package depends on it, or when the
 * settings may hoist it.
 */
export function pnpmReach(
  lock: string,
  pkg: string,
  declared: Iterable<string>,
  npmrc = "",
  workspace = "",
): Reach | null {
  // pnpm 9 lists each install's dependencies under `snapshots:`, earlier versions under `packages:`.
  const found = new Map([...blocks(lock, "packages"), ...blocks(lock, "snapshots")]);
  const through = dependentOf(found, pkg, declared);
  if (!through) return null;
  const hoists = pnpmHoists(npmrc, workspace);
  // pnpm's own default public-hoist-pattern lifts these to the top.
  if (hoists === "some" || /eslint|prettier/.test(pkg)) return null;
  return hoists === "all"
    ? { kind: "runs", through, manager: "pnpm" }
    : { kind: "kept-out", through, manager: "pnpm" };
}

const YARN_LINKER = new RegExp(String.raw`^${INDENT}nodeLinker:\s*['"]?([\w-]+)`, "m");

/** The version a block of a `yarn.lock` gives its package. */
function versionIn(lines: string[]): string | undefined {
  return lines.map((line) => /^\s*version:?\s+['"]?([^'"\s]+)/.exec(line)?.[1]).find(Boolean);
}

/**
 * The reach of `pkg`, undeclared, by a `yarn.lock` (with the `.yarnrc.yml` beside it). Yarn 1, or
 * a later Yarn set to `nodeLinker: node-modules`, hoists a package with one version in the lockfile
 * to the top; with two or more, where each goes is not in the lockfile, so null. Plug'n'Play, the
 * default since Yarn 2, and `nodeLinker: pnpm` keep it to its dependents.
 */
export function yarnReach(
  lock: string,
  pkg: string,
  declared: Iterable<string>,
  yarnrc = "",
): Reach | null {
  const found = blocks(lock, null);
  found.delete("__metadata");
  const through = dependentOf(found, pkg, declared);
  if (!through) return null;
  const berry = /^__metadata:/m.test(lock);
  const linker = YARN_LINKER.exec(yarnrc)?.[1] ?? (berry ? "pnp" : "node-modules");
  if (linker !== "node-modules") return { kind: "kept-out", through, manager: "Yarn" };
  const read = new Map<string[], string | undefined>();
  const versions = new Set<string>();
  for (const [key, lines] of found) {
    if (nameOf(key) !== pkg) continue;
    if (!read.has(lines)) read.set(lines, versionIn(lines));
    versions.add(read.get(lines) ?? key);
  }
  return versions.size === 1 ? { kind: "runs", through, manager: "Yarn" } : null;
}
