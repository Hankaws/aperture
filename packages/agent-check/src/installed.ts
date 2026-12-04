/**
 * The installed packages, for the compiler: `/node_modules/…` in its view is
 * `<project>/node_modules/…` on disk. With them, a package's real types are
 * used instead of `any`, so Types reports what the project's own `tsc` would.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import type { InstalledFiles } from "../../../src/lib/workspace/tsc-core.ts";
import { git } from "./git.ts";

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
        `package.json declares ${install.declared} package${install.declared === 1 ? "" : "s"} and none are installed, so the tests cannot run. ` +
        'Install them in an earlier step (npm ci), or set "run-tests: false" if this project has no tests to run.'
      );
    }
    if (install.state !== "incomplete") return null;
    const shown = install.missing.slice(0, 5).join(", ");
    const more = install.missing.length > 5 ? ` and ${install.missing.length - 5} more` : "";
    return (
      `the install did not finish: ${install.missing.length} of ${install.declared} packages in package.json ` +
      `are not in node_modules (${shown}${more}). Fix the install step before this one: ` +
      "a test run now would fail or pass because of the install, not this change."
    );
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
  let root: string | null = null;
  try {
    root = realpathSync(join(cwd, "node_modules"));
  } catch {
    root = null;
  }
  return {
    // A link that leads out of this node_modules (a workspace package, a global store) stays as it
    // is: the compiler only ever sees this install.
    realpath: (path) => {
      if (root === null) return path;
      try {
        const real = realpathSync(onDisk(path));
        if (real === root) return "/node_modules";
        if (!real.startsWith(root + sep)) return path;
        return `/node_modules/${real
          .slice(root.length + 1)
          .split(sep)
          .join("/")}`;
      } catch {
        return path;
      }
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
