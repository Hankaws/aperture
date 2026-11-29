/**
 * Aperture Agent Check: the editor's checks on a pull request. Reads the
 * change from git, runs Parses, Imports resolve, Types, the project's tests
 * and Safety (which reads every changed text file, code or not), and reports as GitHub annotations, a run summary and an exit code.
 *
 * As a GitHub Action its settings arrive as INPUT_* variables; on a machine
 * they are flags (see `parseOptions`).
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { BrowserTests, CheckRow } from "../../../src/lib/workspace/checks.ts";
import {
  addedDependencies,
  lookupPackages,
  skipReason,
  type RegistryFetch,
} from "../../../src/lib/workspace/package-registry.ts";
import { applyLookupsToSafety, replaceSafetyRow } from "../../../src/lib/workspace/package-safety.ts";
import { safetyFindings } from "../../../src/lib/workspace/safety.ts";
import { staticChangeChecks } from "../../../src/lib/workspace/static-checks.ts";
import { baseFromCacheOrRun, type BaselineMode } from "./baseline.ts";
import { mergeBase, repoPrefix } from "./git.ts";
import { installedFiles } from "./installed.ts";
import { loadProject } from "./project.ts";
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
import { runTests, runTestsAtBase, type TestRunner } from "./tests.ts";

export type Options = {
  cwd: string;
  /** A branch, tag or commit; the check compares against where it meets this checkout. */
  base: string;
  runTests: boolean;
  testScript: string;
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
  /** The token the comment is posted with: the workflow's own. */
  token?: string;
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

function hereDir(): string {
  if (typeof __dirname === "string") return __dirname;
  return dirname(fileURLToPath(import.meta.url));
}

/** The compiler's library files: beside the bundle in the action, from node_modules otherwise. */
export function libReader(): (name: string) => string | undefined {
  const bundled = join(hereDir(), "lib");
  let dir = bundled;
  if (!existsSync(join(bundled, "lib.d.ts"))) {
    const load = typeof require === "function" ? require : createRequire(import.meta.url);
    dir = dirname(load.resolve("typescript/lib/lib.d.ts"));
  }
  const texts = new Map<string, string | undefined>();
  return (name) => {
    if (!texts.has(name)) {
      try {
        texts.set(name, readFileSync(join(dir, name), "utf8"));
      } catch {
        texts.set(name, undefined);
      }
    }
    return texts.get(name);
  };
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
  const cwd = resolve(flag(argv, "cwd") ?? input(env, "working-directory") ?? env.GITHUB_WORKSPACE ?? process.cwd());
  return {
    cwd,
    base:
      flag(argv, "base") ??
      input(env, "base") ??
      baseFromEvent(env.GITHUB_EVENT_PATH) ??
      "origin/main",
    runTests: !argv.includes("--no-tests") && testsInput !== "false",
    testScript: flag(argv, "test-script") ?? input(env, "test-script") ?? "test",
    timeoutMs: (Number.isFinite(minutes) && minutes > 0 ? minutes : 10) * 60_000,
    failOn,
    baseline,
    baselineDir: resolve(flag(argv, "baseline-dir") ?? input(env, "baseline-dir") ?? join(cwd, ".aperture", "check-baseline")),
    comment: argv.includes("--comment") || input(env, "comment") === "true",
    token: input(env, "github-token"),
    checkRegistry: !argv.includes("--no-registry") && input(env, "check-registry") !== "false",
  };
}

export type Result = {
  rows: CheckRow[];
  meta: Meta;
  verdict: "red" | "clear";
  exitCode: number;
  text: string;
};

function testsFor(options: Options, rev: string): BrowserTests {
  if (!options.runTests) return { state: "unsupported", reason: "turned off (run-tests: false)." };
  const head = options.testRunner
    ? options.testRunner(
        options.cwd,
        options.testScript,
        options.timeoutMs,
        join(options.cwd, "node_modules"),
      )
    : runTests(options.cwd, options.testScript, options.timeoutMs);
  if (!head.ran) return { state: "unsupported", reason: head.reason };
  const done = {
    state: "done" as const,
    script: options.testScript,
    where: options.testsWhere ?? "on this runner",
  };
  if (head.passed) return { ...done, passed: true, detail: "" };
  const base = baseFromCacheOrRun(options.baseline, options.baselineDir, rev, options.testScript, () =>
    runTestsAtBase(options.cwd, rev, options.testScript, options.timeoutMs, options.testRunner),
  );
  const preexisting = base.run !== null && base.run.ran && !base.run.passed;
  const note = base.cached ? " Compared with a cached baseline for this base." : "";
  return { ...done, passed: false, detail: `${head.detail}${note}`, evidence: head.evidence, preexisting };
}

export function check(options: Options): Result {
  const rev = mergeBase(options.base, options.cwd);
  const project = loadProject(options.cwd, rev);
  const others = project.safetyOnly;
  const meta: Meta = {
    changed: Object.keys(project.changes).length + others.filter((f) => !f.deleted).length,
    deleted: project.deleted.length + others.filter((f) => f.deleted).length,
    notChecked: project.notChecked,
    safetyOnly: others.map((f) => f.path),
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
  const code = Object.keys(project.changes).length + project.deleted.length > 0;
  const rows = shownRows(
    staticChangeChecks({
      tsc: ts,
      readLib: libReader(),
      cache: new Map(),
      before: project.before,
      changes: project.changes,
      deleted: project.deleted,
      tests: code
        ? testsFor(options, rev)
        : { state: "unsupported", reason: "this change touches no code." },
      description: "Pull request",
      tscLimits: RUNNER_TSC_LIMITS,
      installed: installedFiles(options.cwd),
      safetyOnly: others,
      outsidePackages: project.outsidePackages,
    }),
  );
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
  const project = loadProject(options.cwd, rev);
  const { files, edits } = safetyInputs(project);
  const added = addedDependencies(files, edits);
  const npmrc = readNpmrc(options.cwd, files);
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
  try {
    options = parseOptions(argv, env);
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
    const prefix = repoPrefix(options.cwd);
    const annotations = annotationsFor(result.rows).map((a) => ({
      ...a,
      file: `${prefix}${a.file}`,
    }));
    for (const line of workflowCommands(annotations)) console.log(line);
  }
  const pull = env.GITHUB_ACTIONS ? pullFromEvent(env.GITHUB_EVENT_PATH, env.GITHUB_REPOSITORY) : null;
  if (env.GITHUB_STEP_SUMMARY) {
    const summary =
      result.rows.length > 0
        ? summaryMarkdown(result.rows, result.meta, pull)
        : `### Aperture Agent Check\n\n${result.text.replace(/^Aperture Agent Check: /, "")}\n`;
    appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
  }
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `verdict=${result.verdict}\n`);
  if (options.comment && result.rows.length > 0) {
    if (!pull) console.log("Comment: not posted, this run is not for a pull request.");
    else if (!options.token) console.log('Comment: not posted, no token. Pass "github-token" (the default is the workflow\'s own).');
    else {
      const runUrl =
        env.GITHUB_SERVER_URL && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID
          ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
          : null;
      pendingComment = upsertComment(
        { api: env.GITHUB_API_URL ?? "https://api.github.com", token: options.token, ...pull },
        commentMarkdown(result.rows, result.meta, pull, runUrl),
      ).then((outcome) =>
        console.log(outcome.ok ? `Comment: ${outcome.action} on #${pull.number}.` : `Comment: ${outcome.note}`),
      );
    }
  }
  return result.exitCode;
}
