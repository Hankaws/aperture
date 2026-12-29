/**
 * The project's own tests, run on this machine: `npm run <script>` in the
 * checkout. When they fail, the same script runs on the base in a separate
 * worktree, so a failure the change did not cause is reported as one.
 *
 * This runs the pull request's code. That is what a CI test step does anyway;
 * the action's README says to use it on `pull_request`, never on
 * `pull_request_target`, where the code would run with the base's secrets.
 */
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, normalize, sep } from "node:path";
import { foldersToRoot, git, repoPrefix } from "./git.ts";
import { Install } from "./installed.ts";

/**
 * What runs the project's tests: `npm run <script>` unless the project set a
 * command (`pnpm -r test`, `npx turbo run test`), in the project's folder
 * unless it named another one inside it.
 */
export type TestPlan = {
  script: string;
  /** A shell command that runs instead of `npm run <script>`. */
  command?: string;
  /** The folder the tests run in, relative to the project's. */
  dir?: string;
};

/** The `tests` settings in `.aperture/checks.json`, as read from the base. */
export type TestSettings = { command?: string; dir?: string };

export class TestPlans {
  /** What ran, as the report says it: `npm run test`, or the command, and the folder when it is not the project's. */
  static describe(plan: TestPlan): string {
    const what = plan.command ? `\`${plan.command}\`` : `npm run ${plan.script}`;
    return plan.dir ? `${what} in ${plan.dir}` : what;
  }

  /** The baseline cache's key: the script alone for the default, so caches written before stay valid. */
  static key(plan: TestPlan): string {
    if (!plan.command && !plan.dir) return plan.script;
    return `${plan.dir ?? ""}\0${plan.command ?? `npm run ${plan.script}`}`;
  }

  /**
   * `{ "tests": { "command": "…", "directory": "…" } }` in `.aperture/checks.json`.
   * Anything else in the file is the project checks' and maintainer mode's to read.
   */
  static fromChecks(raw: string | undefined): TestSettings {
    if (raw === undefined || !raw.trim()) return {};
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return {};
    }
    const tests = (data as { tests?: unknown } | null)?.tests;
    if (tests === null || typeof tests !== "object" || Array.isArray(tests)) return {};
    const item = tests as Record<string, unknown>;
    const text = (value: unknown) =>
      typeof value === "string" && value.trim() ? value.trim() : undefined;
    const command = text(item.command);
    const dir = text(item.directory);
    return { ...(command ? { command } : {}), ...(dir ? { dir } : {}) };
  }

  /** The folder the tests run in, inside `root`, or why it cannot be used. */
  static folder(root: string, dir: string | undefined): { path: string } | { error: string } {
    if (!dir) return { path: root };
    const clean = normalize(dir).replace(/[\\/]+$/, "");
    if (isAbsolute(clean) || clean === ".." || clean.startsWith(`..${sep}`)) {
      return { error: `the test folder "${dir}" is not inside the project.` };
    }
    const path = join(root, clean);
    try {
      if (statSync(path).isDirectory()) return { path };
    } catch {
      // Reported below.
    }
    return { error: `the test folder "${dir}" is not a folder in the project.` };
  }
}

export type TestRun =
  | { ran: false; reason: string }
  | {
      ran: true;
      passed: boolean;
      detail: string;
      evidence: string;
      /** Cut off at the time limit: it did not finish, which is not the same as failing. */
      timedOut?: boolean;
    };

const FAILURE_LINE = /(✗|✖|×|\bFAIL\b|^not ok\b|AssertionError|\bError:|failed)/;

/** One line saying what failed, and the end of the output in full. */
export function summarizeOutput(
  output: string,
  code: number | null,
): { detail: string; evidence: string } {
  const lines = output.split(/\r?\n/).map((line) => line.trimEnd());
  const first = lines.find((line) => FAILURE_LINE.test(line.trim()));
  const detail = (first?.trim() || `exited with code ${code ?? "unknown"}`).slice(0, 200);
  return { detail, evidence: lines.filter(Boolean).slice(-60).join("\n") };
}

type Manifest = { scripts: Record<string, string>; hasDeps: boolean; workspaces: boolean };

function readScripts(cwd: string): Manifest | string {
  let text: string;
  try {
    text = readFileSync(join(cwd, "package.json"), "utf8");
  } catch {
    return "there is no package.json at the root of the checkout.";
  }
  try {
    const pkg = JSON.parse(text) as {
      scripts?: Record<string, string>;
      dependencies?: object;
      devDependencies?: object;
      workspaces?: unknown;
    };
    const hasDeps =
      Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length >
      0;
    const workspaces = pkg.workspaces !== undefined || existsSync(join(cwd, "pnpm-workspace.yaml"));
    return { scripts: pkg.scripts ?? {}, hasDeps, workspaces };
  } catch {
    return "package.json is not valid JSON.";
  }
}

const NOT_INSTALLED =
  "the dependencies are not installed. Run npm ci (or your package manager's install) before this step.";

/** Whether `npm run <script>` can run in `cwd`, or why not. */
export function testsRunnable(cwd: string, script: string): string | null {
  const pkg = readScripts(cwd);
  if (typeof pkg === "string") return pkg;
  if (!pkg.scripts[script]) {
    // A monorepo's tests usually live in its packages: say how to reach them.
    const hint = pkg.workspaces
      ? ' This looks like a monorepo: set "test-command" (for example "npm test --workspaces --if-present") or "test-directory".'
      : "";
    return `package.json has no "${script}" script.${hint}`;
  }
  // A monorepo package's node_modules may be hoisted to the repository's root.
  if (pkg.hasDeps && Install.state(cwd).state === "absent") return NOT_INSTALLED;
  return null;
}

/** What GitHub hands an action and not a `run:` step: its inputs, the token among them, and the runner's cache and artifacts. */
const OF_THE_ACTION = /^(?:INPUT_|STATE_|ACTIONS_(?:RUNTIME|RESULTS|CACHE)_)/;

/** An action's environment as a `run:` step of the same job would have it, for what the project runs. */
export function stepEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !OF_THE_ACTION.test(name)));
}

/**
 * The environment the project's tests get: a `run:` step's. NODE_TEST_CONTEXT is
 * dropped too: when this tool itself runs under `node --test`, a project's `node
 * --test` would inherit it and report to a parent runner that is not listening,
 * so its failures would go unseen.
 */
export function testEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const { NODE_TEST_CONTEXT: _parent, ...rest } = stepEnv(env);
  return { ...rest, CI: "true", FORCE_COLOR: "0", NO_COLOR: "1" };
}

/**
 * Runs `script` for the project in `dir`, whose dependencies are installed in
 * `modules`. The default runs it here, as a CI step does; Aperture Bot passes
 * one that runs it in a container with no network and no secrets.
 */
export type TestRunner = (
  dir: string,
  script: string,
  timeoutMs: number,
  modules: string,
) => TestRun;

export function runTests(cwd: string, plan: TestPlan, timeoutMs: number): TestRun {
  const folder = TestPlans.folder(cwd, plan.dir);
  if ("error" in folder) return { ran: false, reason: folder.error };
  const where = folder.path;
  // A command's install, when it runs on the project's packages, is judged before it runs (`Install` in main.ts):
  // a tox or cargo command needs no node_modules, even beside a package.json.
  const why = plan.command ? null : testsRunnable(where, plan.script);
  if (why) return { ran: false, reason: why };
  const settings = {
    cwd: where,
    env: testEnv(process.env),
    encoding: "utf8" as const,
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
  };
  const run = plan.command
    ? spawnSync(plan.command, { ...settings, shell: true })
    : spawnSync("npm", ["run", plan.script], { ...settings, shell: process.platform === "win32" });
  if (run.error && (run.error as NodeJS.ErrnoException).code === "ETIMEDOUT") {
    return {
      ran: true,
      passed: false,
      detail: `did not finish in ${Math.round(timeoutMs / 60_000)} minutes.`,
      evidence: `${run.stdout ?? ""}${run.stderr ?? ""}`.split("\n").slice(-60).join("\n"),
      timedOut: true,
    };
  }
  if (run.error) {
    const what = plan.command ? "the test command" : "npm";
    return { ran: false, reason: `${what} could not be started: ${run.error.message}` };
  }
  if (run.status === 0) return { ran: true, passed: true, detail: "", evidence: "" };
  return {
    ran: true,
    passed: false,
    ...summarizeOutput(`${run.stdout ?? ""}\n${run.stderr ?? ""}`, run.status),
  };
}

/** Deletes a folder of ours, or leaves it: on Windows a process that a test left running can still hold it, and the result counts more. */
function discard(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  } catch {
    // It is in the temp folder.
  }
}

/**
 * The same tests on the base, in a throwaway worktree that borrows this
 * checkout's node_modules: the repository's, the project's and the test
 * folder's, where they exist. Null when it could not be set up.
 */
export function runTestsAtBase(
  cwd: string,
  rev: string,
  plan: TestPlan,
  timeoutMs: number,
  runner?: TestRunner,
): TestRun | null {
  const dir = mkdtempSync(join(tmpdir(), "aperture-agent-check-"));
  try {
    git(["worktree", "add", "--detach", "--force", dir, rev], cwd);
  } catch {
    discard(dir);
    return null;
  }
  const links: string[] = [];
  try {
    const modules = join(cwd, "node_modules");
    if (runner) return runner(dir, plan.script, timeoutMs, modules);
    // The worktree is the whole repository: the project is where it is in this checkout.
    const prefix = repoPrefix(cwd).replace(/\/$/, "");
    const project = prefix ? join(dir, prefix) : dir;
    const root = foldersToRoot(cwd).at(-1)!;
    const borrowed = new Set(["", prefix, plan.dir ? join(prefix, plan.dir) : prefix]);
    for (const rel of borrowed) {
      const from = join(root, rel, "node_modules");
      const to = join(dir, rel, "node_modules");
      if (existsSync(from) && existsSync(join(dir, rel)) && !existsSync(to)) {
        // A junction on Windows, where a symbolic link needs a right most people do not have.
        symlinkSync(from, to, "junction");
        links.push(to);
      }
    }
    return runTests(project, plan, timeoutMs);
  } finally {
    try {
      // The links first, so nothing that empties this folder can reach the project's own node_modules.
      // Not rmSync: Node 24 takes a link to a folder for the folder, and refuses.
      for (const link of links) if (lstatSync(link, { throwIfNoEntry: false })) unlinkSync(link);
      git(["worktree", "remove", "--force", dir], cwd);
    } catch {
      discard(dir);
    }
  }
}
