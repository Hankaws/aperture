/**
 * The files the checks read, before and after the change: every JavaScript,
 * TypeScript, JSON, HTML and CSS file in the project, so an import, a caller
 * or a test that a change breaks is in view, not only the changed files.
 * Every other file is there too, unread and empty, so that an import of
 * `./logo.svg` or `./notes.md?raw` finds it.
 *
 * A changed file that is not code (a `.env`, a CI workflow, a YAML lockfile,
 * a key in a `.pem` or `.py`) is still read, before and after, for Safety
 * alone: what it guards against is mostly in files like these.
 */
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { changedFiles, filesAt, git, readAt, repoPrefix, type Change } from "./git.ts";

/**
 * What a check reads at most. Reading is cheap next to the compiler, which has limits of its own
 * (RUNNER_TSC_LIMITS): /proof's biggest repository, grafana at 11,740 files and 117 MB, read in
 * about 50 seconds and 500 MB on a runner, so these leave room above it.
 */
export const LOAD_LIMITS = {
  files: 20_000,
  fileBytes: 1_000_000,
  totalBytes: 200_000_000,
} as const;

/** The limits a check reads within: LOAD_LIMITS, or smaller ones a test sets. */
export type LoadLimits = { files: number; totalBytes: number };

const RELEVANT = /\.(?:[cm]?[jt]sx?|json|html?|css)$/i;
const SKIPPED_DIR = /(^|\/)(node_modules|\.git)\//;

/** A changed file only Safety reads: its text at the base and now. */
export type SafetyOnly = { path: string; oldText: string; newText: string; deleted?: boolean };

export type Project = {
  /** The project's files at the base; files the checks do not read are present and empty. */
  before: Record<string, string>;
  /** Changed and added files: their text now. */
  changes: Record<string, string>;
  /** Files the change deletes. */
  deleted: string[];
  /** Changed files that are not code, read only by Safety. */
  safetyOnly: SafetyOnly[];
  /** Changed files nothing reads: binary, or over the size limit. */
  notChecked: string[];
  /** Set when the project is over LOAD_LIMITS: nothing is checked, and this says why. */
  tooLarge: string | null;
  /**
   * Packages declared outside this folder, when it is one package of a bigger
   * repository: the dependencies and names in every other `package.json` there.
   * A monorepo hoists them, so an import of one is not a missing package.
   */
  outsidePackages: string[];
};

/**
 * Read though not code: `.gitignore`, as an import of a file it leaves out is made by a build, not
 * missing; pnpm's and Yarn's lockfiles and settings, which say whether an undeclared import runs.
 */
const READ_TOO =
  /(^|\/)(\.gitignore|pnpm-lock\.yaml|pnpm-workspace\.yaml|\.npmrc|yarn\.lock|\.yarnrc\.yml)$/;

export function isRelevant(path: string): boolean {
  return (RELEVANT.test(path) || READ_TOO.test(path)) && !SKIPPED_DIR.test(path);
}

/** Text, judged the way git does: no NUL byte near the start. */
function isText(bytes: Buffer): boolean {
  return !bytes.subarray(0, 8_000).includes(0);
}

export function loadProject(cwd: string, rev: string, limits: LoadLimits = LOAD_LIMITS): Project {
  const changes: Record<string, string> = {};
  const deleted: string[] = [];
  const safetyOnly: SafetyOnly[] = [];
  const notChecked: string[] = [];
  const changed = changedFiles(rev, cwd);

  const tracked = filesAt(rev, cwd);
  const listed = tracked.filter(
    (file) => isRelevant(file.path) && file.bytes <= LOAD_LIMITS.fileBytes,
  );
  const total = listed.reduce((n, file) => n + file.bytes, 0);
  if (listed.length > limits.files || total > limits.totalBytes) {
    return {
      before: {},
      changes,
      deleted,
      safetyOnly,
      notChecked: changed.map((change) => change.path),
      outsidePackages: [],
      tooLarge: `The project has ${listed.length.toLocaleString("en-US")} files to read (${Math.round(total / 1_000_000)} MB); the limit is ${limits.files.toLocaleString("en-US")} files and ${limits.totalBytes / 1_000_000} MB.`,
    };
  }
  const before = readAt(
    rev,
    listed.map((file) => file.path),
    cwd,
  );
  // Code over the size limit stays out: empty, it would read as a file with no exports.
  for (const file of tracked) {
    if (!isRelevant(file.path) && !SKIPPED_DIR.test(file.path)) before[file.path] = "";
  }

  // The base text of the changed files only Safety reads, those small enough to read.
  const sizeAt = new Map(tracked.map((file) => [file.path, file.bytes]));
  const others = changed.filter(
    (change) => !isRelevant(change.path) && !SKIPPED_DIR.test(change.path),
  );
  const othersBefore = readAt(
    rev,
    others
      .filter(
        (change) =>
          change.status !== "A" && (sizeAt.get(change.path) ?? 0) <= LOAD_LIMITS.fileBytes,
      )
      .map((change) => change.path),
    cwd,
  );

  for (const change of changed) {
    if (!isRelevant(change.path)) {
      // Present after the change or not, for the imports that name it.
      if (change.status === "D") delete before[change.path];
      else if (!SKIPPED_DIR.test(change.path)) before[change.path] ??= "";
      const other = SKIPPED_DIR.test(change.path) ? null : readOther(cwd, change, othersBefore);
      if (other) safetyOnly.push(other);
      else notChecked.push(change.path);
      continue;
    }
    if (change.status === "D") {
      if (before[change.path] !== undefined) deleted.push(change.path);
      continue;
    }
    const full = join(cwd, change.path);
    let bytes: number;
    try {
      bytes = statSync(full).size;
    } catch {
      continue;
    }
    if (bytes > LOAD_LIMITS.fileBytes) {
      notChecked.push(change.path);
      continue;
    }
    changes[change.path] = readFileSync(full, "utf8");
  }
  return {
    before,
    changes,
    deleted,
    safetyOnly,
    notChecked,
    tooLarge: null,
    outsidePackages: outsidePackages(cwd, rev),
  };
}

/** At most this many `package.json` files are read from the rest of the repository. */
const OUTSIDE_LIMIT = 2_000;

/** What every `package.json` outside `cwd` (in the same repository, at `rev`) declares; empty at the repository's root. */
function outsidePackages(cwd: string, rev: string): string[] {
  const prefix = repoPrefix(cwd);
  if (!prefix) return [];
  const root = git(["rev-parse", "--show-toplevel"], cwd).trim();
  const paths = git(["ls-tree", "-r", "--name-only", "-z", rev], root)
    .split("\0")
    .filter(
      (path) =>
        (path === "package.json" || path.endsWith("/package.json")) &&
        !path.startsWith(prefix) &&
        !SKIPPED_DIR.test(path),
    )
    .slice(0, OUTSIDE_LIMIT);
  // readAt reads relative to the folder it is given; from the root these are the repository's paths.
  const texts = readAt(rev, paths, root);
  const names = new Set<string>();
  for (const raw of Object.values(texts)) {
    try {
      const pkg = JSON.parse(raw) as Record<string, unknown>;
      if (typeof pkg.name === "string") names.add(pkg.name);
      for (const field of [
        "dependencies",
        "devDependencies",
        "peerDependencies",
        "optionalDependencies",
      ]) {
        const deps = pkg[field];
        if (deps && typeof deps === "object") for (const name of Object.keys(deps)) names.add(name);
      }
    } catch {
      // An unreadable package.json declares nothing.
    }
  }
  return [...names].sort();
}

/** A changed file that is not code, as Safety reads it; null when it is binary or too big to read. */
function readOther(cwd: string, change: Change, base: Record<string, string>): SafetyOnly | null {
  const oldText = base[change.path];
  if (change.status !== "A" && oldText === undefined) return null;
  if (oldText !== undefined && oldText.includes("\0")) return null;
  if (change.status === "D")
    return { path: change.path, oldText: oldText!, newText: "", deleted: true };
  let bytes: Buffer;
  try {
    const full = join(cwd, change.path);
    if (statSync(full).size > LOAD_LIMITS.fileBytes) return null;
    bytes = readFileSync(full);
  } catch {
    return null;
  }
  if (!isText(bytes)) return null;
  return { path: change.path, oldText: oldText ?? "", newText: bytes.toString("utf8") };
}

/**
 * The package a change is in, for a repository over LOAD_LIMITS: the deepest folder with its own
 * `package.json` that holds every file the change touches, relative to `cwd`. Checked from there,
 * as `working-directory` would, it is often within the limits when the whole repository is not
 * (one package of a big monorepo). Null when the change reaches outside any one package, a root
 * lockfile or workflow included: checked from a folder, those would go unread.
 */
export function packageScope(cwd: string, rev: string): string | null {
  const changed = changedFiles(rev, cwd).map((change) => change.path);
  if (changed.length === 0) return null;
  const packages = new Set(
    filesAt(rev, cwd)
      .map((file) => file.path)
      .filter((path) => path.endsWith("/package.json") && !SKIPPED_DIR.test(path))
      .map((path) => path.slice(0, -"/package.json".length)),
  );
  const first = changed[0]!;
  const parts = first.split("/").slice(0, -1);
  for (let depth = parts.length; depth > 0; depth--) {
    const dir = parts.slice(0, depth).join("/");
    if (packages.has(dir) && changed.every((path) => path.startsWith(`${dir}/`))) return dir;
  }
  return null;
}
