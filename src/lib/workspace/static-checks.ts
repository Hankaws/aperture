/**
 * The checks a change gets without running any of its code: Parses, Imports
 * resolve, Types (real `tsc`, before and after) and the tests row's tampering
 * rule. The benchmark and the MCP server's `check_change` both answer with
 * this, so they cannot drift from each other or from the editor.
 *
 * The compiler and its library files are passed in, so this runs in Node
 * tests (files read from disk) and in the server bundle (files bundled by Vite).
 */
import type ts from "typescript";
import { isTestPath } from "../runner/tampering.ts";
import {
  changeChecks,
  safetyRow,
  type BrowserTests,
  type CheckRow,
  type TscCheck,
} from "./checks.ts";
import { projectChecksRow } from "./project-checks.ts";
import { safetyFindings } from "./safety.ts";
import { importersOf, importIssues } from "./module-graph.ts";

export { importersOf };
import {
  checkProject,
  compilerOptions,
  libFilesFor,
  declaresPackage,
  REACT_NATIVE_SHIM,
  VITE_SHIM,
  parseErrorsOf,
  tscIssue,
  type InstalledFiles,
  type TscCache,
  type TscLimits,
  type TscResult,
} from "./tsc-core.ts";
import { pathsToCheck } from "./tsc-paths.ts";
import { configFor, configIncludesPath } from "./tsconfig-for.ts";
import { tsParseCheck } from "./ts-parse.ts";
import type { ProposedEdit } from "./types.ts";

type Ts = typeof ts;

/** A standard library file by name (`lib.es2022.d.ts`), or undefined when there is none. */
export type LibReader = (name: string) => string | undefined;

function issues(result: TscResult): Record<string, string[]> {
  if (!result.ok) return {};
  return Object.fromEntries(
    Object.entries(result.diagnostics).map(([path, rows]) => [path, rows.map(tscIssue)]),
  );
}

/**
 * What the editor's tsc worker would answer for this change. Each changed file is checked under
 * the tsconfig that governs it (`tsconfig-for.ts`): one program per tsconfig, before and after,
 * so a monorepo package or a Vite app's `tsconfig.app.json` brings its own options. A project
 * with one tsconfig gets one program, as before.
 */
export function typecheckChange(
  tsc: Ts,
  before: Record<string, string>,
  after: Record<string, string>,
  changed: string[],
  readLib: LibReader,
  cache: TscCache,
  limits?: TscLimits,
  installed?: InstalledFiles,
): TscCheck {
  const paths = pathsToCheck(after, changed);
  if (paths.length === 0) return null;
  const started = Date.now();
  const groups = new Map<string | null, string[]>();
  for (const path of paths) {
    const config = configFor(tsc, after, path);
    if (config !== null && !configIncludesPath(tsc, after, config, path)) continue;
    groups.set(config, [...(groups.get(config) ?? []), path]);
  }
  const afterIssues: Record<string, string[]> = {};
  const beforeIssues: Record<string, string[]> = {};
  const parse: Record<string, string[]> = {};
  let checked = 0;
  for (const [config, group] of groups) {
    const rootDir = config?.includes("/") ? config.slice(0, config.lastIndexOf("/")) : "";
    // A package whose own install is missing is checked as an uninstalled project is.
    const own =
      installed && (installed.packageInstalled?.(rootDir) ?? true) ? installed : undefined;
    // Its packages' types are missing, so React Native's globals are too, when it uses React
    // Native, and Vite's `import.meta.env`, when it uses Vite.
    const uses = (names: string[]) => !own && packageDeclares(after, rootDir, group, names);
    const shim =
      (uses(["react-native", "expo"]) ? REACT_NATIVE_SHIM : "") + (uses(["vite"]) ? VITE_SHIM : "");
    const afterOptions = compilerOptions(tsc, after, {
      installed: own,
      config: config ?? undefined,
    });
    const afterResult = checkProject(
      tsc,
      after,
      group,
      libFilesFor(tsc, afterOptions, readLib),
      afterOptions,
      cache,
      limits,
      own,
      rootDir,
      shim,
    );
    if (!afterResult.ok) return { state: "unavailable", reason: afterResult.reason };
    Object.assign(afterIssues, issues(afterResult));
    Object.assign(parse, parseErrorsOf(afterResult));
    checked = Math.max(checked, afterResult.files);
    const known = group.filter((path) => before[path] !== undefined);
    if (known.length === 0) continue;
    // The tsconfig as it was, when the change did not add it.
    const beforeConfig =
      config !== null && before[config] !== undefined ? config : configFor(tsc, before, known[0]!);
    const beforeOptions = compilerOptions(tsc, before, {
      installed,
      config: beforeConfig ?? undefined,
    });
    const beforeResult = checkProject(
      tsc,
      before,
      known,
      libFilesFor(tsc, beforeOptions, readLib),
      beforeOptions,
      cache,
      limits,
      own,
      rootDir,
      shim,
    );
    Object.assign(beforeIssues, issues(beforeResult));
  }
  return {
    state: "done",
    after: afterIssues,
    before: beforeIssues,
    parse,
    checked,
    ms: Date.now() - started,
  };
}

/**
 * Whether these files belong to a package that uses one of `names` (React Native, Vite): the
 * nearest package.json above any of them, or the one beside their tsconfig, declares it.
 */
function packageDeclares(
  files: Record<string, string>,
  rootDir: string,
  paths: string[],
  names: readonly string[],
): boolean {
  const nearest = (path: string): string | undefined => {
    let dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    for (;;) {
      const manifest = files[dir ? `${dir}/package.json` : "package.json"];
      if (manifest !== undefined) return manifest;
      if (!dir) return undefined;
      dir = dir.includes("/") ? dir.slice(0, dir.lastIndexOf("/")) : "";
    }
  };
  if (declaresPackage(files[rootDir ? `${rootDir}/package.json` : "package.json"], names))
    return true;
  return paths.some((path) => declaresPackage(nearest(path), names));
}

/** The changed paths as staged edits on `before`, the way Composer stages them. */
export function editsFor(
  before: Record<string, string>,
  changes: Record<string, string>,
  description: string,
): ProposedEdit[] {
  return Object.keys(changes)
    .filter((path) => changes[path] !== before[path])
    .sort()
    .map((path) => ({
      id: `change:${path}`,
      path,
      oldText: before[path] ?? "",
      newText: changes[path]!,
      description,
      status: "pending" as const,
    }));
}

/**
 * The Imports row with what deleting files broke: an import of a deleted file,
 * in a file that still exists, that resolved before the change.
 */
function withDeletedImports(
  rows: CheckRow[],
  importers: string[],
  before: Record<string, string>,
  after: Record<string, string>,
  outside: readonly string[] = [],
): CheckRow[] {
  const broken = importers
    .map((path) => {
      const was = new Set(importIssues(path, before, outside));
      return {
        path,
        issues: importIssues(path, after, outside).filter((issue) => !was.has(issue)),
      };
    })
    .filter((row) => row.issues.length > 0);
  if (broken.length === 0) return rows;
  const lines = broken.flatMap((row) => row.issues.map((issue) => `${row.path}: ${issue}`));
  return rows.map((row) => {
    if (row.id !== "imports") return row;
    const more = lines.length - 1 + (row.status === "fail" ? 1 : 0);
    return {
      id: "imports",
      label: row.label,
      status: "fail",
      detail:
        row.status === "fail" ? row.detail : `${lines[0]}${more > 0 ? ` (+${more} more)` : ""}`,
      path: row.status === "fail" ? row.path : broken[0]!.path,
      evidence: [row.status === "fail" ? row.evidence : null, ...lines].filter(Boolean).join("\n"),
    };
  });
}

/**
 * Every check row for `changes` on top of `before`, with nothing executed.
 * `tests` is what to say about the tests (a browser run, a runner's run, or
 * why none ran); the tampering rule still turns the row red on its own.
 * `deleted` files are gone after the change: whatever imported them is
 * checked again, and a deleted test file counts as removing its tests.
 */
export function staticChangeChecks(input: {
  tsc: Ts;
  readLib: LibReader;
  cache: TscCache;
  before: Record<string, string>;
  changes: Record<string, string>;
  deleted?: string[];
  tests: BrowserTests;
  description?: string;
  tscLimits?: TscLimits;
  /** The installed packages, where there are some: their real types instead of `any`. */
  installed?: InstalledFiles;
  /**
   * Changed files that are not code (a `.env`, a CI workflow, a YAML
   * lockfile): only the Safety row reads them, since the others cannot.
   */
  safetyOnly?: Array<{ path: string; oldText: string; newText: string; deleted?: boolean }>;
  /** Packages declared above the project's root (a package checked on its own in a monorepo). */
  outsidePackages?: readonly string[];
  /** How long the project's own checks may take together, where not as on a shared server. */
  projectMs?: number;
}): CheckRow[] {
  const description = input.description ?? "Staged change";
  const deleted = (input.deleted ?? []).filter((path) => input.before[path] !== undefined);
  const edits = editsFor(input.before, input.changes, description);
  const after = { ...input.before };
  for (const edit of edits) after[edit.path] = edit.newText;
  for (const path of deleted) delete after[path];
  const importers = importersOf(input.before, after, deleted);
  const tscCheck = typecheckChange(
    input.tsc,
    input.before,
    after,
    [...new Set([...edits.map((edit) => edit.path), ...importers])],
    input.readLib,
    input.cache,
    input.tscLimits,
    input.installed,
  );
  // A deleted test file is staged as emptied, which the tampering rule reads as deleting its tests.
  const emptied = deleted.filter(isTestPath).map((path) => ({
    id: `delete:${path}`,
    path,
    oldText: input.before[path]!,
    newText: "",
    description,
    status: "pending" as const,
  }));
  // A file that imported a deleted one is part of this change even though its text is not: it is
  // listed unchanged, so Parses and Types look at it (Imports is judged against `after` below).
  const edited = new Set(edits.map((edit) => edit.path));
  const touched = importers
    .filter((path) => !edited.has(path))
    .map((path) => ({
      id: `importer:${path}`,
      path,
      oldText: input.before[path]!,
      newText: input.before[path]!,
      description,
      status: "pending" as const,
    }));
  const rows = changeChecks({
    files: input.before,
    edits: [...edits, ...touched, ...emptied],
    render: null,
    browser: input.tests,
    tsc: tscCheck,
    parse: tsParseCheck(input.tsc),
    ...(input.outsidePackages ? { outsidePackages: input.outsidePackages } : {}),
    ...(input.projectMs ? { projectMs: input.projectMs } : {}),
  });
  const checked = withDeletedImports(rows, importers, input.before, after, input.outsidePackages);
  const others = input.safetyOnly ?? [];
  if (others.length === 0) return checked;
  const files = { ...input.before };
  for (const other of others) files[other.path] = other.oldText;
  const safety = safetyRow(safetyFindings(files, [...edits, ...emptied, ...others]));
  // The project's own checks can name any file, a workflow or a Python script as well as code.
  const project = projectChecksRow(files, [...edits, ...others], input.projectMs);
  return checked.map((row) =>
    row.id === "safety" ? safety : row.id === "project" && project ? project : row,
  );
}
