/**
 * What runs a project's tests when nobody said: the order CI starter
 * workflows and monorepo tools use. Eng Perf's run on 137 agent pull requests
 * found 7 of 18 missed build/test/lint failures had no root `test` script or
 * no root package.json at all, so `npm run test` alone skipped them.
 *
 *  1. The root script, with the package manager the project uses.
 *  2. A monorepo's runner: turbo, nx, then pnpm or npm workspaces.
 *  3. Python: uv, tox, then pytest.
 *  4. `cargo test --workspace`.
 *  5. `go test ./...`.
 *
 * Only a tool that is on this machine is picked; `--affected` modes are never
 * used, since they need the full history.
 */
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";

export type Detected =
  /** `npm run <script>`, as before any detection. */
  | { kind: "npm-script"; script: string }
  /** A command, the file that picked it, and the changed files it tests (null: JS and TS only). */
  | { kind: "command"; command: string; found: string; files: RegExp | null }
  | { kind: "none"; reason: string };

/** Whether a program is installed here. Injected in tests. */
export type HasTool = (bin: string) => boolean;

type Manifest = { scripts: Record<string, string>; workspaces: boolean } | null;

export class TestCommands {
  static detect(dir: string, script: string, has: HasTool = TestCommands.onPath): Detected {
    const pkg = TestCommands.manifest(dir);
    const file = (name: string) => existsSync(join(dir, name));
    if (pkg?.scripts[script]) {
      const pm = TestCommands.packageManager(dir);
      if (pm !== "npm" && has(pm)) {
        return {
          kind: "command",
          command: `${pm} run ${script}`,
          found: "package.json",
          files: null,
        };
      }
      return { kind: "npm-script", script };
    }
    const missingTools: string[] = [];
    const candidates: Array<{
      when: boolean;
      bin: string;
      command: string;
      found: string;
      files: RegExp | null;
    }> = [
      {
        when: TestCommands.turboHas(dir, script),
        bin: "npx",
        command: `npx --no-install turbo run ${script}`,
        found: "turbo.json",
        files: null,
      },
      {
        when: file("nx.json") && pkg !== null,
        bin: "npx",
        command: `npx --no-install nx run-many -t ${script}`,
        found: "nx.json",
        files: null,
      },
      {
        when: file("pnpm-workspace.yaml"),
        bin: "pnpm",
        command: `pnpm -r --if-present run ${script}`,
        found: "pnpm-workspace.yaml",
        files: null,
      },
      {
        when: pkg?.workspaces === true,
        bin: "npm",
        command: `npm run ${script} --workspaces --if-present`,
        found: "package.json workspaces",
        files: null,
      },
      {
        when: file("uv.lock"),
        bin: "uv",
        command: "uv run pytest",
        found: "uv.lock",
        files: PYTHON,
      },
      { when: file("tox.ini"), bin: "tox", command: "tox", found: "tox.ini", files: PYTHON },
      {
        when: TestCommands.pytestConfigured(dir),
        bin: "python3",
        command: "python3 -m pytest",
        found: "a pytest config",
        files: PYTHON,
      },
      {
        when: file("Cargo.toml"),
        bin: "cargo",
        command: "cargo test --workspace",
        found: "Cargo.toml",
        files: /\.rs$|(^|\/)Cargo\.(toml|lock)$/,
      },
      {
        when: file("go.mod"),
        bin: "go",
        command: "go test ./...",
        found: "go.mod",
        files: /\.go$|(^|\/)go\.(mod|sum)$/,
      },
    ];
    for (const candidate of candidates) {
      if (!candidate.when) continue;
      if (!has(candidate.bin)) {
        missingTools.push(
          `${candidate.found} asks for ${candidate.bin}, which is not on this runner`,
        );
        continue;
      }
      return {
        kind: "command",
        command: candidate.command,
        found: candidate.found,
        files: candidate.files,
      };
    }
    if (missingTools.length > 0) return { kind: "none", reason: `${missingTools[0]}.` };
    if (pkg === null) {
      return {
        kind: "none",
        reason:
          'there is no package.json, and no turbo, nx, workspace, Python, Cargo or Go project at the root. Set "test-command" to run the tests.',
      };
    }
    return {
      kind: "none",
      reason: `package.json has no "${script}" script. Set "test-command" to run the tests another way.`,
    };
  }

  /** The package manager the project pins (`packageManager`) or whose lockfile it has; npm otherwise. */
  static packageManager(dir: string): "npm" | "pnpm" | "yarn" | "bun" {
    try {
      const pinned = (
        JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { packageManager?: unknown }
      ).packageManager;
      if (typeof pinned === "string") {
        const name = pinned.split("@")[0];
        if (name === "pnpm" || name === "yarn" || name === "bun" || name === "npm") return name;
      }
    } catch {
      // No package.json, or not JSON: the lockfiles decide.
    }
    if (existsSync(join(dir, "pnpm-lock.yaml"))) return "pnpm";
    if (existsSync(join(dir, "yarn.lock"))) return "yarn";
    if (existsSync(join(dir, "bun.lock")) || existsSync(join(dir, "bun.lockb"))) return "bun";
    return "npm";
  }

  /** On PATH, found without running it: `go` has no `--version`, and nothing here should start a program to ask. */
  static onPath(bin: string): boolean {
    // Windows starts a program by its extension: a file without one is a script for another shell.
    const names = process.platform === "win32" ? [`${bin}.exe`, `${bin}.cmd`, `${bin}.bat`] : [bin];
    for (const folder of (process.env.PATH ?? "").split(delimiter)) {
      if (!folder) continue;
      for (const name of names) {
        try {
          const path = join(folder, name);
          if (statSync(path).isFile()) {
            if (process.platform !== "win32") accessSync(path, constants.X_OK);
            return true;
          }
        } catch {
          // Not here, or not executable: the next folder.
        }
      }
    }
    return false;
  }

  private static manifest(dir: string): Manifest {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
        scripts?: Record<string, string>;
        workspaces?: unknown;
      };
      return { scripts: pkg.scripts ?? {}, workspaces: pkg.workspaces !== undefined };
    } catch {
      return null;
    }
  }

  /** turbo.json with the task: turbo fails on one it does not know. */
  private static turboHas(dir: string, script: string): boolean {
    try {
      const turbo = JSON.parse(readFileSync(join(dir, "turbo.json"), "utf8")) as {
        tasks?: Record<string, unknown>;
        pipeline?: Record<string, unknown>;
      };
      return Boolean((turbo.tasks ?? turbo.pipeline ?? {})[script]);
    } catch {
      return false;
    }
  }

  private static pytestConfigured(dir: string): boolean {
    const read = (name: string) => {
      try {
        return readFileSync(join(dir, name), "utf8");
      } catch {
        return "";
      }
    };
    return (
      existsSync(join(dir, "pytest.ini")) ||
      existsSync(join(dir, "conftest.py")) ||
      read("pyproject.toml").includes("[tool.pytest") ||
      read("setup.cfg").includes("[tool:pytest]")
    );
  }
}

const PYTHON =
  /\.py$|(^|\/)(pyproject\.toml|setup\.cfg|tox\.ini|pytest\.ini|uv\.lock|requirements[^/]*\.txt)$/;
