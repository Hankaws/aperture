/**
 * Aperture Agent Check: the editor's checks on a pull request. Reads the
 * change from git, runs Parses, Imports resolve, Types, the project's tests
 * and Safety (which reads every changed text file, code or not), and reports as GitHub annotations, a run summary and an exit code.
 *
 * As a GitHub Action its settings arrive as INPUT_* variables; on a machine
 * they are flags (see `parseOptions`).
 */
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { BrowserTests, CheckRow } from "../../../src/lib/workspace/checks.ts";
import {
  addedDependencies,
  lookupPackages,
  skipReason,
  type RegistryFetch,
} from "../../../src/lib/workspace/package-registry.ts";
import {
  applyLookupsToSafety,
  replaceSafetyRow,
} from "../../../src/lib/workspace/package-safety.ts";
import { safetyFindings } from "../../../src/lib/workspace/safety.ts";
import { staticChangeChecks } from "../../../src/lib/workspace/static-checks.ts";
import { baseFromCacheOrRun, type BaselineMode } from "./baseline.ts";
import { changedFiles, diffNumstat, mergeBase, readAt, repoPrefix } from "./git.ts";
import { Install, installedFiles } from "./installed.ts";
import { bundledCompiler, compilerFor, projectTypeScriptMajor } from "./compiler.ts";
import { loadProject, packageScope, type LoadLimits } from "./project.ts";
import { upsertComment } from "./comment.ts";
import {
  annotationsFor,
  commentMarkdown,
  consoleText,
  shownRows,
  summaryMarkdown,
  verdict,
  workflowCommands,
  type Meta,
  type PullRef,
} from "./report.ts";
import { runTests, runTestsAtBase, TestPlans, type TestPlan, type TestRunner } from "./tests.ts";
import { TestCommands } from "./detect.ts";
import { verificationRows } from "./verify.ts";
import { fetchOpenPulls, listOpenPulls } from "../../../src/lib/github/open-pulls.ts";
import {
  maintainerRow,
  parseMaintainerConfig,
  POLICY_PATHS,
  type ChangedFile,
  type MaintainerPull,
  type NeighborPull,
} from "../../../src/lib/workspace/maintainer-checks.ts";
import { CHECKS_PATH, OWN_CHECKS_MS } from "../../../src/lib/workspace/project-checks.ts";

export type Options = {
  /** What a check reads at most; LOAD_LIMITS unless a test sets smaller ones. */
  loadLimits?: LoadLimits;
  cwd: string;
  /** A branch, tag or commit; the check compares against where it meets this checkout. */
  base: string;
  runTests: boolean;
  testScript: string;
  /**
   * A shell command that runs the tests instead of `npm run <testScript>`.
   * Unset, `.aperture/checks.json` on the base may name one (`tests.command`).
   */
  testCommand?: string;
  /**
   * The folder the tests run in, relative to `cwd`. Unset, `.aperture/checks.json`
   * on the base may name one (`tests.directory`), and otherwise `cwd` itself.
   */
  testDir?: string;
  timeoutMs: number;
  failOn: "red" | "never";
  /** Where the tests run. Unset, on this machine. */
  testRunner?: TestRunner;
  /** How the report says where `testRunner` ran them, e.g. "in a container with no network". */
  testsWhere?: string;
  /**
   * `recompute` runs the base every time. `cache` stores that result by base
   * commit and script, and reuses it while the base stays put.
   */
  baseline: BaselineMode;
  /** Where a cached baseline is written. Ignored when `baseline` is `recompute`. */
  baselineDir: string;
  /** Keep one comment on the pull request with the result (off unless asked). */
  comment?: boolean;
  /** The token the comment is posted with: the workflow's own. Also used, read-only, to list other open pull requests in maintainer mode. */
  token?: string;
  /**
   * `maintainer` turns on the opt-in reviews for open-source maintainers.
   * Unset, they stay off unless `.aperture/checks.json` enables them.
   */
  mode?: "default" | "maintainer";
  /** The pull request this run is for, when the GitHub event names one. */
  pull?: PullRef & MaintainerPull;
  /** Other open pull requests, already fetched. */
  neighbors?: NeighborPull[];
  /** Other open pull requests were asked for and could not be listed. */
  neighborsUnavailable?: boolean;
  /** Contributing guides and pull request templates, when already read. */
  policies?: Record<string, string>;
  /**
   * Look up newly added package names on the public npm registry (on unless
   * turned off). Only the package name is sent, never the project's code.
   */
  checkRegistry?: boolean;
  /** The fetch used for registry lookups, when one is injected (tests). */
  registryFetch?: RegistryFetch;
};

/** The runner can afford a bigger project than a browser tab. */
export const RUNNER_TSC_LIMITS = { files: 3_000, bytes: 30_000_000, where: "on this runner" };

/** The bundled compiler's library files: beside the bundle in the action, from node_modules otherwise. */
export function libReader(): (name: string) => string | undefined {
  return bundledCompiler().readLib;
}

/** The pull request a GitHub event is for, or null for a push. */
export function pullFromEvent(eventPath: string | undefined, repository?: string): PullRef | null {
  if (!eventPath) return null;
  try {
    const event = JSON.parse(readFileSync(eventPath, "utf8")) as {
      pull_request?: { number?: number };
      repository?: { full_name?: string };
    };
    const number = event.pull_request?.number;
    const repo = event.repository?.full_name ?? repository;
    return typeof number === "number" && repo ? { repo, number } : null;
  } catch {
    return null;
  }
}

/** Commenting is a trusted-workflow opt-in; never attempt it on forks or other events. */
export function commentPullFromEvent(env: NodeJS.ProcessEnv): PullRef | null {
  if (
    env.GITHUB_ACTIONS !== "true" ||
    env.GITHUB_EVENT_NAME !== "pull_request" ||
    !env.GITHUB_EVENT_PATH ||
    !env.GITHUB_REPOSITORY
  )
    return null;
  try {
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, "utf8")) as {
      pull_request?: {
        number?: number;
        head?: { repo?: { id?: number; full_name?: string } };
        base?: { repo?: { id?: number; full_name?: string } };
      };
      repository?: { id?: number; full_name?: string };
    };
    const repo = event.repository;
    const pr = event.pull_request;
    const number = pr?.number;
    const fullName = repo?.full_name;
    const id = repo?.id;
    if (
      typeof number !== "number" ||
      !Number.isSafeInteger(number) ||
      number < 1 ||
      typeof fullName !== "string" ||
      !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(fullName) ||
      fullName.split("/").some((part) => part === "." || part === "..") ||
      fullName.toLowerCase() !== env.GITHUB_REPOSITORY.toLowerCase() ||
      typeof id !== "number" ||
      !Number.isSafeInteger(id) ||
      id < 1
    )
      return null;
    for (const identity of [pr?.base?.repo, pr?.head?.repo]) {
      if (
        identity?.id !== id ||
        typeof identity.full_name !== "string" ||
        identity.full_name.toLowerCase() !== fullName.toLowerCase()
      )
        return null;
    }
    return { repo: fullName, number };
  } catch {
    return null;
  }
}

/** The pull request's title, body and author, for maintainer mode. A push has none. */
export function pullContextFromEvent(
  eventPath: string | undefined,
  repository?: string,
): (PullRef & MaintainerPull) | null {
  if (!eventPath) return null;
  try {
    const event = JSON.parse(readFileSync(eventPath, "utf8")) as {
      pull_request?: {
        number?: number;
        title?: string;
        body?: string | null;
        user?: { login?: string; type?: string };
      };
      repository?: { full_name?: string };
    };
    const number = event.pull_request?.number;
    const repo = event.repository?.full_name ?? repository;
    if (typeof number !== "number" || !repo) return null;
    return {
      repo,
      number,
      title: event.pull_request?.title ?? `Pull request #${number}`,
      body: event.pull_request?.body ?? "",
      author: event.pull_request?.user?.login ?? "",
      authorType: event.pull_request?.user?.type,
    };
  } catch {
    return null;
  }
}

/** Contributing guides and pull request templates in the checkout. */
export function readPolicies(cwd: string): Record<string, string> {
  const out: Record<string, string> = {};
  const take = (path: string) => {
    const full = join(cwd, path);
    try {
      if (!existsSync(full) || !statSync(full).isFile()) return;
      out[path] = readFileSync(full, "utf8").slice(0, 200_000);
    } catch {
      // An unreadable file is left out: the disclosure review then sees one less policy.
    }
  };
  for (const path of POLICY_PATHS) take(path);
  const folder = join(cwd, ".github", "PULL_REQUEST_TEMPLATE");
  try {
    if (existsSync(folder) && statSync(folder).isDirectory()) {
      for (const name of readdirSync(folder)) {
        if (!/\.(?:md|txt)$/i.test(name)) continue;
        take(`.github/PULL_REQUEST_TEMPLATE/${name}`);
      }
    }
  } catch {
    // The folder is optional.
  }
  return out;
}

function changedForMaintainer(cwd: string, rev: string, extra: string[]): ChangedFile[] {
  const files: ChangedFile[] = [];
  const seen = new Set<string>();
  for (const row of diffNumstat(rev, cwd)) {
    files.push(row);
    seen.add(row.path);
  }
  for (const path of extra) {
    if (seen.has(path)) continue;
    files.push({ path, added: 0, removed: 0 });
    seen.add(path);
  }
  return files;
}

/** Each changed file, how it changed and its lines added and removed, for the comment's picture. */
function changeList(cwd: string, rev: string): Meta["files"] {
  const counts = new Map(diffNumstat(rev, cwd).map((row) => [row.path, row]));
  return changedFiles(rev, cwd).map((change) => ({
    path: change.path,
    status: change.status === "A" ? "added" : change.status === "D" ? "removed" : "modified",
    added: counts.get(change.path)?.added ?? 0,
    removed: counts.get(change.path)?.removed ?? 0,
  }));
}

/** The base a GitHub event names: the pull request's base, or the commit before a push. */
export function baseFromEvent(eventPath: string | undefined): string | null {
  if (!eventPath) return null;
  try {
    const event = JSON.parse(readFileSync(eventPath, "utf8")) as {
      pull_request?: { base?: { sha?: string } };
      before?: string;
    };
    if (event.pull_request?.base?.sha) return event.pull_request.base.sha;
    if (event.before && !/^0+$/.test(event.before)) return event.before;
  } catch {
    // An unreadable event file is the same as none.
  }
  return null;
}

function flag(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(`--${name}`);
  return at === -1 ? undefined : argv[at + 1];
}

function input(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[`INPUT_${name.toUpperCase()}`];
  return value === undefined || value.trim() === "" ? undefined : value.trim();
}

function optional<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  const text = value?.trim();
  return text ? ({ [key]: text } as Record<K, string>) : {};
}

/** Settings from flags first, then action inputs, then the defaults. */
export function parseOptions(argv: string[], env: NodeJS.ProcessEnv): Options {
  const failOn = flag(argv, "fail-on") ?? input(env, "fail-on") ?? "red";
  if (failOn !== "red" && failOn !== "never")
    throw new Error(`fail-on must be "red" or "never", not "${failOn}".`);
  const minutes = Number(flag(argv, "timeout-minutes") ?? input(env, "timeout-minutes") ?? 10);
  const testsInput = input(env, "run-tests");
  const baseline = flag(argv, "baseline") ?? input(env, "baseline") ?? "recompute";
  if (baseline !== "recompute" && baseline !== "cache") {
    throw new Error(`baseline must be "recompute" or "cache", not "${baseline}".`);
  }
  const mode = flag(argv, "mode") ?? input(env, "mode") ?? "default";
  if (mode !== "default" && mode !== "maintainer")
    throw new Error(`mode must be "maintainer" when set, not "${mode}".`);
  const cwd = resolve(
    flag(argv, "cwd") ?? input(env, "working-directory") ?? env.GITHUB_WORKSPACE ?? process.cwd(),
  );
  return {
    cwd,
    base:
      flag(argv, "base") ??
      input(env, "base") ??
      baseFromEvent(env.GITHUB_EVENT_PATH) ??
      "origin/main",
    runTests: !argv.includes("--no-tests") && testsInput !== "false",
    testScript: flag(argv, "test-script") ?? input(env, "test-script") ?? "test",
    ...optional("testCommand", flag(argv, "test-command") ?? input(env, "test-command")),
    ...optional("testDir", flag(argv, "test-dir") ?? input(env, "test-directory")),
    timeoutMs: (Number.isFinite(minutes) && minutes > 0 ? minutes : 10) * 60_000,
    failOn,
    baseline,
    baselineDir: resolve(
      flag(argv, "baseline-dir") ??
        input(env, "baseline-dir") ??
        join(cwd, ".aperture", "check-baseline"),
    ),
    comment: argv.includes("--comment") || input(env, "comment") === "true",
    token: input(env, "github-token"),
    mode,
    checkRegistry: !argv.includes("--no-registry") && input(env, "check-registry") !== "false",
  };
}

function peekChecks(cwd: string, base: string): string | undefined {
  try {
    return readAt(mergeBase(base, cwd), [CHECKS_PATH], cwd)[CHECKS_PATH];
  } catch {
    return undefined;
  }
}

export type Result = {
  rows: CheckRow[];
  meta: Meta;
  verdict: "red" | "clear";
  exitCode: number;
  text: string;
};

/** Changed files besides JS and TS that a project's own test command is there for. */
const OTHER_CODE = /\.(py|rs|go|rb|java|kt|swift|c|cc|cpp|h|hpp|cs|php)$/;

/**
 * `files`: changed files besides JS and TS that make the tests worth running.
 * `usesPackages`: the tests run on the project's installed packages, so a
 * missing install is amber, or red when the change edited it (a detected
 * pytest, cargo or go run does not).
 */
type Planned = { plan: TestPlan; files: RegExp | null; usesPackages: boolean } | { reason: string };

/**
 * What runs the tests: the command and folder from the flags or inputs, else
 * from `.aperture/checks.json` on the base (so a pull request cannot swap the
 * command for one that always passes). Without a command, the one the project
 * looks like it uses (`TestCommands.detect`), which is `npm run <testScript>`
 * for a project with that script and npm. A `testRunner` (Aperture Bot's
 * sandbox) runs the script only. `files` are the changed files besides JS and
 * TS that make the tests worth running.
 */
function testPlan(options: Options, checks: string | undefined): Planned {
  if (options.testRunner)
    return { plan: { script: options.testScript }, files: null, usesPackages: true };
  const fromFile = TestPlans.fromChecks(checks);
  const command = options.testCommand ?? fromFile.command;
  const dir = options.testDir ?? fromFile.dir;
  const at = dir ? { dir } : {};
  if (command)
    return { plan: { script: "test", command, ...at }, files: OTHER_CODE, usesPackages: true };
  const folder = TestPlans.folder(options.cwd, dir);
  if ("error" in folder) return { reason: folder.error };
  const found = TestCommands.detect(folder.path, options.testScript);
  if (found.kind === "none") return { reason: found.reason };
  if (found.kind === "npm-script")
    return { plan: { script: found.script, ...at }, files: null, usesPackages: true };
  return {
    plan: { script: "test", command: found.command, ...at },
    files: found.files,
    usesPackages: found.files === null,
  };
}

function testsFor(options: Options, rev: string, planned: Planned): BrowserTests {
  if (!options.runTests) return { state: "unsupported", reason: "turned off (run-tests: false)." };
  if (options.testRunner && (options.testCommand || options.testDir)) {
    return {
      state: "unsupported",
      reason: `a test command or folder runs on this machine only, not ${options.testsWhere ?? "in the sandbox"}.`,
    };
  }
  if ("reason" in planned) return { state: "unsupported", reason: planned.reason };
  const { plan } = planned;
  const head = options.testRunner
    ? options.testRunner(
        options.cwd,
        options.testScript,
        options.timeoutMs,
        join(options.cwd, "node_modules"),
      )
    : runTests(options.cwd, plan, options.timeoutMs);
  if (!head.ran) return { state: "unsupported", reason: head.reason };
  const done = {
    state: "done" as const,
    script: plan.script,
    where: options.testsWhere ?? "on this runner",
    ...(plan.command || plan.dir ? { ran: TestPlans.describe(plan) } : {}),
  };
  if (head.passed) return { ...done, passed: true, detail: "" };
  const base = baseFromCacheOrRun(
    options.baseline,
    options.baselineDir,
    rev,
    TestPlans.key(plan),
    () => runTestsAtBase(options.cwd, rev, plan, options.timeoutMs, options.testRunner),
  );
  const note = base.cached ? " Compared with a cached baseline for this base." : "";
  if (head.timedOut) {
    // A run that did not finish says nothing about the change, unless the base finishes in the same time.
    const finished = base.run !== null && base.run.ran && !base.run.timedOut;
    if (finished) {
      return {
        ...done,
        passed: false,
        detail: `${head.detail.replace(/\.$/, "")}, and the base finished in that time.${note}`,
        evidence: head.evidence,
      };
    }
    const why =
      base.run !== null && base.run.ran
        ? "the base did not finish either"
        : "the base could not be run to compare";
    return {
      ...done,
      passed: false,
      detail: `${head.detail.replace(/\.$/, "")}, and ${why}.${note}`,
      evidence: head.evidence,
      preexisting: true,
      timedOut: true,
    };
  }
  const preexisting = base.run !== null && base.run.ran && !base.run.passed;
  return {
    ...done,
    passed: false,
    detail: `${head.detail}${note}`,
    evidence: head.evidence,
    preexisting,
  };
}

export function check(given: Options): Result {
  const rev = mergeBase(given.base, given.cwd);
  let options = given;
  let project = loadProject(given.cwd, rev, given.loadLimits);
  // Over the read limit, a change all in one package is checked from that package, as
  // `working-directory` would: often within the limits when the whole repository is not.
  let scope: { dir: string; whole: string } | null = null;
  if (project.tooLarge) {
    const dir = packageScope(given.cwd, rev);
    const inner = dir ? loadProject(join(given.cwd, dir), rev, given.loadLimits) : null;
    if (dir && inner && !inner.tooLarge) {
      scope = { dir, whole: project.tooLarge };
      options = { ...given, cwd: join(given.cwd, dir) };
      project = inner;
    }
  }
  const others = project.safetyOnly;
  const meta: Meta = {
    changed: Object.keys(project.changes).length + others.filter((f) => !f.deleted).length,
    deleted: project.deleted.length + others.filter((f) => f.deleted).length,
    notChecked: project.notChecked,
    safetyOnly: others.map((f) => f.path),
    ...(scope ? { scope: scope.dir, overLimit: scope.whole } : {}),
    files: changeList(options.cwd, rev),
  };
  if (project.tooLarge) {
    const text = `Aperture Agent Check: not checked. ${project.tooLarge}`;
    return { rows: [], meta, verdict: "clear", exitCode: 0, text };
  }
  if (meta.changed === 0 && meta.deleted === 0) {
    const text =
      "Aperture Agent Check: nothing to check. Every file this change touches is binary or over 1 MB.";
    return { rows: [], meta, verdict: "clear", exitCode: 0, text };
  }
  // A change with no code in it (a workflow, a .env, docs) gets Safety; its tests are as they were.
  // Python, Rust or Go counts when that is what the project's tests run.
  const planned = options.runTests ? testPlan(options, project.before[CHECKS_PATH]) : null;
  const testedFiles = planned && "plan" in planned ? planned.files : null;
  const code =
    Object.keys(project.changes).length + project.deleted.length > 0 ||
    (testedFiles !== null && others.some((file) => testedFiles.test(file.path)));
  // A missing or half-finished install is never a skip that reads as clear: the tests could not say
  // anything. It is amber, like a timeout, unless this change edits what gets installed (a lockfile,
  // package.json's packages): then the base installs what it always did and the head does not, so it
  // is red. Only for tests that run on the project's packages (not a detected pytest, cargo or go),
  // and never for Aperture Bot's sandbox (`testRunner`), which does its own install checks.
  const install = Install.problem(options.cwd);
  const testDir =
    planned && "plan" in planned && planned.plan.dir ? join(options.cwd, planned.plan.dir) : null;
  const installProblem =
    code && planned && "plan" in planned && planned.usesPackages && !options.testRunner
      ? (install ?? (testDir ? Install.problem(testDir) : null))
      : null;
  const installEdits = installProblem
    ? Install.changedInputs(rev, testDir ? [options.cwd, testDir] : [options.cwd])
    : [];
  // The project's own TypeScript decides the compiler: 6.0 for a project on 6 or 7, else 5.9.
  const tsMajor = projectTypeScriptMajor(options.cwd, { ...project.before, ...project.changes });
  const compiler = compilerFor(tsMajor);
  const rows = shownRows(
    staticChangeChecks({
      tsc: compiler.ts,
      readLib: compiler.readLib,
      cache: new Map(),
      before: project.before,
      changes: project.changes,
      deleted: project.deleted,
      tests: !code
        ? { state: "unsupported", reason: "this change touches no code." }
        : installProblem
          ? { state: "unsupported", reason: installProblem }
          : testsFor(options, rev, planned ?? { reason: "turned off (run-tests: false)." }),
      description: "Pull request",
      tscLimits: RUNNER_TSC_LIMITS,
      // Half an install's types report errors tsc would not: Types then checks as it does with none.
      installed: install ? undefined : installedFiles(options.cwd),
      safetyOnly: others,
      outsidePackages: project.outsidePackages,
      projectMs: OWN_CHECKS_MS,
    }),
  ).map((row) =>
    installProblem && row.id === "tests"
      ? Install.testsRow(row, installProblem, installEdits)
      : row.id === "types" && compiler !== bundledCompiler() && row.status !== "skip"
        ? {
            ...row,
            detail: `${row.detail} Checked with TypeScript ${compiler.version}, as this project is on TypeScript ${tsMajor}.`,
          }
        : row,
  );
  if (
    code &&
    options.runTests &&
    !(options.testRunner && (options.testCommand || options.testDir))
  ) {
    const plan = planned && "plan" in planned ? planned.plan : null;
    const dir = options.testRunner
      ? undefined
      : (options.testDir ?? TestPlans.fromChecks(project.before[CHECKS_PATH]).dir);
    const ranTests = rows.some((row) => row.id === "tests" && row.status !== "skip");
    rows.push(...verificationRows(options, rev, ranTests ? plan : null, dir));
  }
  // The base file is the one in force, so a pull request cannot turn the mode off to get past it.
  const maintainer = maintainerRow({
    config: parseMaintainerConfig(project.before[CHECKS_PATH], options.mode ?? "default"),
    files: changedForMaintainer(options.cwd, rev, [
      ...Object.keys(project.changes),
      ...project.deleted,
      ...others.map((file) => file.path),
      ...project.notChecked,
    ]),
    pull: options.pull,
    neighbors: options.neighbors,
    neighborsUnavailable: options.neighborsUnavailable,
    policies: options.policies ?? readPolicies(options.cwd),
  });
  if (maintainer) rows.push(maintainer);
  const result = verdict(rows);
  return {
    rows,
    meta,
    verdict: result,
    exitCode: result === "red" && options.failOn === "red" ? 1 : 0,
    text: consoleText(rows, meta),
  };
}

function safetyInputs(project: ReturnType<typeof loadProject>): {
  files: Record<string, string>;
  edits: Array<{ path: string; newText: string; deleted?: boolean }>;
} {
  const files = { ...project.before };
  const edits: Array<{ path: string; newText: string; deleted?: boolean }> = [
    ...Object.entries(project.changes).map(([path, newText]) => ({ path, newText })),
    ...project.deleted.map((path) => ({ path, newText: "", deleted: true as const })),
    ...project.safetyOnly,
  ];
  for (const other of project.safetyOnly) files[other.path] = other.oldText;
  return { files, edits };
}

function readNpmrc(cwd: string, files: Record<string, string>): string | undefined {
  if (files[".npmrc"]) return files[".npmrc"];
  try {
    return readFileSync(join(cwd, ".npmrc"), "utf8");
  } catch {
    return undefined;
  }
}

/**
 * The check, then a registry lookup of any newly added package names, unless
 * that lookup was turned off.
 */
export async function checkWithRegistry(options: Options): Promise<Result> {
  const result = check(options);
  if (options.checkRegistry === false || result.rows.length === 0) return result;
  const rev = mergeBase(options.base, options.cwd);
  // From the package the check ran from, when the repository was over the read limit.
  const cwd = result.meta.scope ? join(options.cwd, result.meta.scope) : options.cwd;
  const project = loadProject(cwd, rev, options.loadLimits);
  const { files, edits } = safetyInputs(project);
  const added = addedDependencies(files, edits);
  const npmrc = readNpmrc(cwd, files);
  const toCheck = added.filter((dep) => !skipReason(dep, npmrc)).map((dep) => dep.name);
  if (toCheck.length === 0) return result;
  const lookups = await lookupPackages(toCheck, { fetch: options.registryFetch });
  const rows = replaceSafetyRow(
    result.rows,
    applyLookupsToSafety(safetyFindings(files, edits), files, edits, lookups, npmrc),
  );
  const decided = verdict(rows);
  return {
    rows,
    meta: result.meta,
    verdict: decided,
    exitCode: decided === "red" && options.failOn === "red" ? 1 : 0,
    text: consoleText(rows, result.meta),
  };
}

/** The pull request comment being posted, if one is: the CLI waits for it before it exits. */
export let pendingComment: Promise<void> | null = null;

/** Runs the check and reports it where it runs: a GitHub runner, or a terminal. */
export async function main(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  pendingComment = null;
  let options: Options;
  let result: Result;
  // Read comment eligibility before any project scripts run. This is a
  // conservative behavior check, not a sandbox for untrusted code.
  const commentTarget = commentPullFromEvent(env);
  try {
    options = parseOptions(argv, env);
    const ctx = pullContextFromEvent(env.GITHUB_EVENT_PATH, env.GITHUB_REPOSITORY);
    if (ctx) options.pull = ctx;
    const config = parseMaintainerConfig(
      peekChecks(options.cwd, options.base),
      options.mode ?? "default",
    );
    if (config.enabled && config.duplicate && ctx) {
      const listed = await listOpenPulls({
        repo: ctx.repo,
        except: ctx.number,
        token: options.token,
        api: env.GITHUB_API_URL,
        get: fetchOpenPulls,
      });
      if ("error" in listed) options.neighborsUnavailable = true;
      else options.neighbors = listed.pulls;
    }
    result = await checkWithRegistry(options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.log(
      env.GITHUB_ACTIONS
        ? `::error title=Aperture Agent Check::${message}`
        : `Aperture Agent Check: ${message}`,
    );
    return 2;
  }
  console.log(result.text);
  if (env.GITHUB_ACTIONS) {
    // GitHub names files from the repository root; a project in a subfolder reports from there.
    const prefix = `${repoPrefix(options.cwd)}${result.meta.scope ? `${result.meta.scope}/` : ""}`;
    const annotations = annotationsFor(result.rows).map((a) => ({
      ...a,
      file: `${prefix}${a.file}`,
    }));
    for (const line of workflowCommands(annotations)) console.log(line);
  }
  const found = env.GITHUB_ACTIONS
    ? pullFromEvent(env.GITHUB_EVENT_PATH, env.GITHUB_REPOSITORY)
    : null;
  // GitHub's own address, so links to a file's change work on GitHub Enterprise too.
  const pull = found && env.GITHUB_SERVER_URL ? { ...found, server: env.GITHUB_SERVER_URL } : found;
  if (env.GITHUB_STEP_SUMMARY) {
    const summary =
      result.rows.length > 0
        ? summaryMarkdown(result.rows, result.meta, pull)
        : `### Aperture Agent Check\n\n${result.text.replace(/^Aperture Agent Check: /, "")}\n`;
    appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  }
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `verdict=${result.verdict}\n`);
  if (options.comment && result.rows.length > 0) {
    if (!commentTarget)
      console.log(
        "Comment: not posted, this is not a verified same-repository pull_request event. The checks above are unaffected.",
      );
    else if (!options.token)
      console.log("Comment: not posted, no token. The checks above are unaffected.");
    else {
      const runUrl =
        env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID
          ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
          : null;
      pendingComment = upsertComment(
        {
          api: env.GITHUB_API_URL ?? "https://api.github.com",
          token: options.token,
          ...commentTarget,
        },
        commentMarkdown(
          result.rows,
          result.meta,
          env.GITHUB_SERVER_URL
            ? { ...commentTarget, server: env.GITHUB_SERVER_URL }
            : commentTarget,
          runUrl,
        ),
      ).then((outcome) =>
        console.log(
          outcome.ok
            ? `Comment: ${outcome.action} on #${commentTarget.number}.`
            : `Comment: ${outcome.note}`,
        ),
      );
    }
  }
  return result.exitCode;
}
