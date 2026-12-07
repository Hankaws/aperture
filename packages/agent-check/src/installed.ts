/**
 * The installed packages, for the compiler: `/node_modules/…` in its view is
 * `<project>/node_modules/…` on disk. With them, a package's real types are
 * used instead of `any`, so Types reports what the project's own `tsc` would.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import type { InstalledFiles } from "../../../src/lib/workspace/tsc-core.ts";
import { git, readAt } from "./git.ts";

/** Files whose change changes what an install puts in, wherever they sit. */
const INSTALL_FILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "bun.lock",
  "bun.lockb",
  ".npmrc",
  ".yarnrc",
  ".yarnrc.yml",
]);

/** The package.json fields an install reads. Scripts, name and the rest do not change what is installed. */
const INSTALL_FIELDS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
  "bundleDependencies",
  "bundledDependencies",
  "overrides",
  "resolutions",
  "pnpm",
  "packageManager",
  "workspaces",
  "engines",
];

/**
 * Whether the project's install finished. Agent Check installs nothing: an
 * earlier step does, and when that step is missing or failed softly (`|| true`,
 * `continue-on-error`, a package manager that gave up halfway), tests run on
 * it fail or pass for reasons that have nothing to do with the change, and
 * Types with half the packages' types reports errors `tsc` would not.
 */
export type InstallState =
  | { state: "none" }
  | { state: "absent"; declared: number }
  | { state: "complete" }
  | { state: "incomplete"; missing: string[]; declared: number };

export class Install {
  /** The project's install, judged by the packages its package.json declares. */
  static state(cwd: string): InstallState {
    const declared = Install.declared(cwd);
    if (declared.length === 0) return { state: "none" };
    if (!Install.anyModules(cwd)) return { state: "absent", declared: declared.length };
    const missing = declared.filter((name) => !Install.resolves(cwd, name));
    if (missing.length === 0) return { state: "complete" };
    return { state: "incomplete", missing, declared: declared.length };
  }

  /** What is wrong with the install, or null when there is nothing to install or it finished. */
  static problem(cwd: string): string | null {
    const install = Install.state(cwd);
    if (install.state === "absent") {
      return (
        `package.json declares ${install.declared} package${install.declared === 1 ? "" : "s"} and none are installed ` +
        `(${Install.list(Install.declared(cwd))}), so the tests cannot run. ` +
        'Install them in an earlier step (npm ci), or set "run-tests: false" if this project has no tests to run.'
      );
    }
    if (install.state !== "incomplete") return null;
    return (
      `the install did not finish: ${install.missing.length} of ${install.declared} packages in package.json ` +
      `are not in node_modules (${Install.list(install.missing)}). Fix the install step before this one: ` +
      "a test run now would fail or pass because of the install, not this change."
    );
  }

  /**
   * What this change edits that an install reads, from the repository's root:
   * a lockfile or package manager config, or the packages a package.json
   * declares. Only in the project's folders (`dirs`), the folders above them
   * (a monorepo's root lockfile) and below them (its workspaces), so another
   * project in the same repository is not this one's install. Empty when the
   * install is the base's: then a failed install fails at the base too, and is
   * not the change's.
   */
  static changedInputs(rev: string, dirs: string[]): string[] {
    const from = dirs[0]!;
    let top: string;
    try {
      top = git(["rev-parse", "--show-toplevel"], from).trim();
    } catch {
      return [];
    }
    const scopes = dirs.map((dir) => relative(top, dir).split(sep).join("/"));
    const inScope = (path: string) => {
      const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
      return scopes.some(
        (scope) =>
          scope === "" ||
          path.startsWith(`${scope}/`) ||
          folder === "" ||
          scope === folder ||
          scope.startsWith(`${folder}/`),
      );
    };
    const names = (args: string[]) => git(args, top).split("\0").filter(Boolean);
    const changed = [
      ...new Set([
        ...names(["diff", "--name-only", "--no-renames", "-z", rev]),
        ...names(["ls-files", "--others", "--exclude-standard", "-z"]),
      ]),
    ].filter(inScope);
    const packages = changed.filter((path) => path.split("/").pop() === "package.json");
    let before: Record<string, string> = {};
    try {
      before = readAt(rev, packages, top);
    } catch {
      before = {};
    }
    return changed.filter((path) => {
      const name = path.split("/").pop()!;
      if (INSTALL_FILES.has(name)) return true;
      if (name !== "package.json") return false;
      let after: string | undefined;
      try {
        after = readFileSync(join(top, path), "utf8");
      } catch {
        after = undefined;
      }
      return Install.fields(before[path]) !== Install.fields(after);
    });
  }

  /**
   * Tests when the install failed. Amber when this change edits nothing an
   * install reads: the base's install is the same one, so it fails there too,
   * as a timeout the base shares does. Red when it does: the base installs
   * what it always did, and this change's install is the one that fails.
   */
  static testsRow<Row extends { status: string; detail: string }>(
    row: Row,
    problem: string,
    edits: string[],
  ): Row {
    if (edits.length === 0) {
      return {
        ...row,
        status: "warn",
        detail:
          `Not run, not blamed on this change: ${problem} ` +
          "This change does not edit what gets installed (a lockfile, or the packages in package.json), so the same install fails at the base.",
      } as Row;
    }
    const shown =
      edits.slice(0, 3).join(", ") + (edits.length > 3 ? ` and ${edits.length - 3} more` : "");
    return {
      ...row,
      status: "fail",
      detail: `Not run: ${problem} This change edits what gets installed (${shown}), so the failed install is the change's, not the base's.`,
    } as Row;
  }

  /** A package.json's install fields, in a form that ignores key order and formatting. */
  private static fields(text: string | undefined): string {
    if (text === undefined) return "";
    let pkg: Record<string, unknown>;
    try {
      pkg = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return text;
    }
    const sorted = (value: unknown): unknown =>
      value === null || typeof value !== "object"
        ? value
        : Array.isArray(value)
          ? value.map(sorted)
          : Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, sorted((value as Record<string, unknown>)[key])]),
            );
    return JSON.stringify(INSTALL_FIELDS.map((field) => sorted(pkg[field]) ?? null));
  }

  /** Up to five names, and how many more. */
  private static list(names: string[]): string {
    const more = names.length > 5 ? ` and ${names.length - 5} more` : "";
    return `${names.slice(0, 5).join(", ")}${more}`;
  }

  /** Dependencies and devDependencies: what an install puts in by default. Optional and peer ones may be left out. */
  private static declared(cwd: string): string[] {
    try {
      const pkg = JSON.parse(readFileSync(join(cwd, "package.json"), "utf8")) as {
        dependencies?: Record<string, unknown>;
        devDependencies?: Record<string, unknown>;
      };
      return [
        ...new Set([
          ...Object.keys(pkg.dependencies ?? {}),
          ...Object.keys(pkg.devDependencies ?? {}),
        ]),
      ];
    } catch {
      return [];
    }
  }

  /** A node_modules here or above: a monorepo package's may be hoisted to the root. */
  private static anyModules(cwd: string): boolean {
    return Install.upward(cwd, (dir) => existsSync(join(dir, "node_modules")));
  }

  /** Found the way Node finds it: `node_modules/<name>` here or in a folder above. */
  private static resolves(cwd: string, name: string): boolean {
    return Install.upward(cwd, (dir) =>
      existsSync(join(dir, "node_modules", name, "package.json")),
    );
  }

  /** From `from` up to the repository's root, and no further: a node_modules outside the checkout is not its install. */
  private static upward(from: string, found: (dir: string) => boolean): boolean {
    let top: string;
    try {
      top = git(["rev-parse", "--show-toplevel"], from).trim();
    } catch {
      top = from;
    }
    let dir = from;
    for (;;) {
      if (found(dir)) return true;
      const up = dirname(dir);
      if (dir === top || up === dir || !dir.startsWith(top)) return false;
      dir = up;
    }
  }
}

export function installedFiles(cwd: string): InstalledFiles | undefined {
  if (!existsSync(join(cwd, "node_modules"))) return undefined;
  const onDisk = (path: string) => join(cwd, path.slice(1));
  const kind = (path: string) => {
    try {
      return statSync(onDisk(path));
    } catch {
      return null;
    }
  };
  // The checkout's real folder: a link is followed when it lands anywhere inside it, so pnpm's
  // `node_modules/.pnpm` store, a monorepo package's own `node_modules`, and one workspace
  // package linked into another all read as the compiler would see them on disk.
  let root: string | null = null;
  try {
    root = realpathSync(cwd);
  } catch {
    root = null;
  }
  return {
    // A link that leads out of the checkout (a global store) stays as it is: the compiler only
    // ever sees this checkout and its install.
    realpath: (path) => {
      if (root === null) return path;
      try {
        const real = realpathSync(onDisk(path));
        if (real === root) return "/";
        if (!real.startsWith(root + sep)) return path;
        return `/${real
          .slice(root.length + 1)
          .split(sep)
          .join("/")}`;
      } catch {
        return path;
      }
    },
    packageInstalled: (dir) => {
      const state = Install.state(dir ? join(cwd, dir) : cwd).state;
      return state === "complete" || state === "none";
    },
    read: (path) => {
      try {
        return readFileSync(onDisk(path), "utf8");
      } catch {
        return undefined;
      }
    },
    isFile: (path) => kind(path)?.isFile() ?? false,
    isDirectory: (path) => kind(path)?.isDirectory() ?? false,
    folders: (path) => {
      try {
        return readdirSync(onDisk(path), { withFileTypes: true })
          .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
          .map((entry) => entry.name);
      } catch {
        return [];
      }
    },
  };
}
