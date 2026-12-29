/**
 * Additional read-only verification scripts a project defines in package.json,
 * such as golden:check. This filters accidental side effects; it is not a
 * sandbox, and these scripts run the pull request's code like its tests.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckRow } from "../../../src/lib/workspace/checks.ts";
import { baseFromCacheOrRun } from "./baseline.ts";
import { TestCommands } from "./detect.ts";
import { readAt } from "./git.ts";
import { Install } from "./installed.ts";
import type { Options } from "./main.ts";
import { runTests, runTestsAtBase, TestPlans, type TestPlan, type TestRun } from "./tests.ts";

type Scripts = Record<string, unknown>;

const SAFE_NAME = /^[a-z][a-z0-9]*(?:[:-][a-z0-9]+)*$/;
const VERIFY_NAME =
  /^(?:(?:check|verify|validate)(?:[:-].+)?|.+[:-](?:check|verify|validate)|(?:test|tests)[:-](?:golden|goldens|snapshot|snapshots|contract|contracts)|(?:golden|goldens|snapshot|snapshots)[:-]test)$/;
const STANDARD = new Set(["build", "lint", "typecheck", "type-check", "types", "test", "tests"]);
const UNSAFE = new Set(
  (
    "rm rmdir del delete remove destroy drop clean cleanup clear purge prune rimraf reset kill sudo " +
    "fix fixes autofix write writes rewrite overwrite update updates upgrade record generate gen codegen " +
    "apply seed migrate sync refresh patch bump install uninstall " +
    "watch watchall watchmode dev develop development serve server start preview interactive ui storybook nodemon " +
    "deploy deployment publish release upload push promote prod production staging " +
    "curl wget e2e live online network toolchain"
  ).split(" "),
);

function normalizeCommand(command: string): string {
  return command
    .trim()
    .replace(/\s+/g, " ")
    .replace(/\s*&&\s*/g, " && ");
}

function own(scripts: Scripts, name: string): string | undefined {
  const value = Object.hasOwn(scripts, name) ? scripts[name] : undefined;
  return typeof value === "string" && value.trim() ? value : undefined;
}

function unsafe(text: string): boolean {
  return text
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => UNSAFE.has(word));
}

export function manifestScripts(raw: string | undefined): Scripts {
  try {
    const scripts = (JSON.parse(raw ?? "") as { scripts?: unknown } | null)?.scripts;
    return scripts !== null && typeof scripts === "object" && !Array.isArray(scripts)
      ? (scripts as Scripts)
      : {};
  } catch {
    return {};
  }
}

function tokens(command: string): string[] {
  return (command.match(/"[^"]*"|'[^']*'|[^\s]+/g) ?? []).map((token) => {
    const first = token[0];
    return token.length >= 2 && (first === '"' || first === "'") && token.endsWith(first)
      ? token.slice(1, -1)
      : token;
  });
}

/** Undefined when this is not a package manager command; name null when it is not a plain script call. */
function reference(command: string): { name: string | null } | undefined {
  const [pm, ...rest] = tokens(command.trim());
  if (pm !== "npm" && pm !== "pnpm" && pm !== "yarn" && !(pm === "bun" && rest[0] === "run"))
    return undefined;
  if (rest[0] === "run" || rest[0] === "run-script") {
    const at = rest[1] === "--silent" || rest[1] === "-s" ? 2 : 1;
    return { name: rest.length === at + 1 ? rest[at]! : null };
  }
  if (rest[0] === "test") return { name: rest.length === 1 ? "test" : null };
  if (pm === "pnpm" || pm === "yarn") return { name: rest.length === 1 ? rest[0]! : null };
  return { name: null };
}

function allowed(args: string[]): boolean {
  const [bin, ...rest] = args;
  const has = (...flags: string[]) => rest.some((arg) => flags.includes(arg));
  if (has("-u", "-w")) return false;
  switch (bin) {
    case "node":
    case "tsx":
    case "ts-node":
      return (
        rest.length > 0 &&
        !rest.some((arg) =>
          /^(?:-e|-p|-pe|-ep|-i|--eval|--print|--interactive|--inspect.*|--input-type)(?:=|$)/.test(
            arg,
          ),
        )
      );
    case "bun":
      return rest[0] === "test" || (rest[0] !== undefined && /\.[cm]?[jt]sx?$/.test(rest[0]));
    case "python":
    case "python3":
      if (rest[0] === "-m") return ["pytest", "unittest", "mypy", "flake8"].includes(rest[1] ?? "");
      return rest[0] !== undefined && !rest[0].startsWith("-");
    case "vitest":
      return rest[0] === "run" || rest.includes("--run");
    case "prettier":
      return has("--check", "--list-different", "-c", "-l");
    case "biome":
      return ["check", "lint", "ci"].includes(rest[0] ?? "");
    case "ruff":
      return rest[0] === "check" || (rest[0] === "format" && has("--check", "--diff"));
    case "black":
      return has("--check", "--diff");
    case "git":
      return (
        rest[0] === "diff" &&
        has("--check", "--exit-code", "--quiet") &&
        !rest.some((arg) => arg.startsWith("--output") || arg === "--ext-diff")
      );
    case "tsc":
    case "vue-tsc":
    case "svelte-check":
    case "eslint":
    case "oxlint":
    case "stylelint":
    case "knip":
    case "tsd":
    case "madge":
    case "jest":
    case "mocha":
    case "ava":
    case "pytest":
    case "mypy":
    case "flake8":
    case "diff":
    case "cmp":
      return true;
    default:
      return false;
  }
}

class Expansion {
  private budget = 200;

  private scripts: Scripts;
  private safe: boolean;

  constructor(scripts: Scripts, safe: boolean) {
    this.scripts = scripts;
    this.safe = safe;
  }

  script(name: string, stack: string[] = []): string[] | null {
    const command = own(this.scripts, name);
    if (command === undefined || stack.includes(name) || stack.length > 30 || --this.budget < 0)
      return null;
    if (this.safe && unsafe(name)) return null;
    const next = [...stack, name];
    const out: string[] = [];
    for (const part of [
      own(this.scripts, "pre" + name),
      command,
      own(this.scripts, "post" + name),
    ]) {
      if (part === undefined) continue;
      const result = this.command(part, next);
      if (result === null) return null;
      out.push(...result);
    }
    return out;
  }

  command(command: string, stack: string[] = []): string[] | null {
    const out: string[] = [];
    for (const raw of command.split("&&")) {
      const part = normalizeCommand(raw);
      if (!part) return null;
      if (this.safe && (/[;&|<>$\x60\\\r\n()^]/.test(part) || unsafe(part))) return null;
      const args = tokens(part);
      let start = 0;
      while (start < args.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(args[start]!)) start++;
      const actual = args.slice(start);
      const ref = reference(start === 0 ? part : actual.join(" "));
      if (start === 0 && ref?.name && own(this.scripts, ref.name) !== undefined) {
        const nested = this.script(ref.name, stack);
        if (nested === null) return null;
        out.push(...nested);
      } else {
        if (this.safe && (ref !== undefined || !allowed(actual))) return null;
        out.push(part);
      }
    }
    return out;
  }
}

function expand(scripts: Scripts, name: string, safe = false): string[] | null {
  return new Expansion(scripts, safe).script(name);
}

/** Whether every part only repeats the project's standard build, lint, type or test checks. */
function repeatsStandard(scripts: Scripts, name: string, stack: string[] = []): boolean {
  const command = own(scripts, name);
  if (command === undefined || stack.includes(name)) return false;
  const same = (part: string) =>
    [...STANDARD].some((standard) => {
      const existing = own(scripts, standard);
      return existing !== undefined && standard !== name && normalizeCommand(existing) === part;
    });
  if (same(normalizeCommand(command))) return true;
  return command
    .split("&&")
    .map((part) => normalizeCommand(part))
    .every((part) => {
      const ref = reference(part);
      if (ref?.name) {
        if (STANDARD.has(ref.name)) return own(scripts, ref.name) !== undefined;
        return repeatsStandard(scripts, ref.name, [...stack, name]);
      }
      return same(part);
    });
}

/** Safe verification scripts in manifest order, without repeating checks that already run. */
export function detectVerification(scripts: Scripts, executed?: string): string[] {
  const candidates: Array<{ name: string; leaves: string[] }> = [];
  for (const name of Object.keys(scripts)) {
    if (!SAFE_NAME.test(name) || !VERIFY_NAME.test(name) || STANDARD.has(name)) continue;
    const leaves = expand(scripts, name, true);
    if (leaves === null || leaves.length === 0 || repeatsStandard(scripts, name)) continue;
    candidates.push({ name, leaves });
  }
  const covered = new Set<string>();
  const direct = executed ? reference(executed)?.name : undefined;
  if (executed) {
    const expanded = direct
      ? expand(scripts, direct)
      : new Expansion(scripts, false).command(executed);
    for (const leaf of expanded ?? [normalizeCommand(executed)]) covered.add(leaf);
  }
  // Smaller checks first, so an aggregate does not run its constituent checks a second time.
  const selected = new Set<string>();
  const ordered = [...candidates].sort((a, b) => new Set(a.leaves).size - new Set(b.leaves).size);
  for (const candidate of ordered) {
    if (candidate.name === direct) continue;
    if (candidate.leaves.every((leaf) => covered.has(leaf))) continue;
    selected.add(candidate.name);
    for (const leaf of candidate.leaves) covered.add(leaf);
  }
  return candidates.filter((candidate) => selected.has(candidate.name)).map((c) => c.name);
}

function planFor(pm: string, script: string, dir?: string): TestPlan {
  return {
    script,
    ...(pm !== "npm" ? { command: pm + " run " + script } : {}),
    ...(dir ? { dir } : {}),
  };
}

function basePackageManager(files: Record<string, string>, prefix: string): string {
  let pm = "npm";
  try {
    const pinned = (
      JSON.parse(files[prefix + "package.json"] ?? "") as { packageManager?: unknown } | null
    )?.packageManager;
    const name = typeof pinned === "string" ? pinned.split("@")[0] : undefined;
    if (name === "npm" || name === "pnpm" || name === "yarn" || name === "bun") pm = name;
    else if (files[prefix + "pnpm-lock.yaml"] !== undefined) pm = "pnpm";
    else if (files[prefix + "yarn.lock"] !== undefined) pm = "yarn";
    else if (files[prefix + "bun.lock"] !== undefined || files[prefix + "bun.lockb"] !== undefined)
      pm = "bun";
  } catch {
    // No valid base manifest: there is no base script to run.
  }
  return pm !== "npm" && TestCommands.onPath(pm) ? pm : "npm";
}

/** Runs each detected verification script, and on failure the same script at the base. */
export function verificationRows(
  options: Options,
  rev: string,
  plan: TestPlan | null,
  dir: string | undefined,
): CheckRow[] {
  const folder = TestPlans.folder(options.cwd, dir);
  if ("error" in folder) return [];
  let raw: string;
  try {
    raw = readFileSync(join(folder.path, "package.json"), "utf8");
  } catch {
    return [];
  }
  const executed = plan ? (plan.command ?? "npm run " + plan.script) : undefined;
  const names = detectVerification(manifestScripts(raw), executed);
  if (names.length === 0) return [];
  const prefix = dir ? dir.replace(/\\/g, "/").replace(/\/+$/, "") + "/" : "";
  const baseFiles = readAt(
    rev,
    ["package.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb"].map(
      (file) => prefix + file,
    ),
    options.cwd,
  );
  const baseScripts = manifestScripts(baseFiles[prefix + "package.json"]);
  const headPm = TestCommands.packageManager(folder.path);
  const chosen = headPm !== "npm" && TestCommands.onPath(headPm) ? headPm : "npm";
  const basePm = basePackageManager(baseFiles, prefix);
  const runner = options.testRunner;
  const problem = runner
    ? null
    : (Install.problem(options.cwd) ?? (dir ? Install.problem(folder.path) : null));

  return names.map((name): CheckRow => {
    const headPlan = runner ? { script: name } : planFor(chosen, name, dir);
    const row = { id: ("verify:" + name) as CheckRow["id"], label: name };
    if (problem) return { ...row, status: "skip", detail: "Not run: " + problem };
    const head = runner
      ? runner(options.cwd, name, options.timeoutMs, join(options.cwd, "node_modules"))
      : runTests(options.cwd, headPlan, options.timeoutMs);
    if (!head.ran) return { ...row, status: "warn", detail: "Not run: " + head.reason };
    if (head.passed)
      return {
        ...row,
        status: "pass",
        detail:
          TestPlans.describe(headPlan) +
          " passed " +
          (options.testsWhere ?? "on this runner") +
          ".",
      };

    const failed = { ...row, detail: head.detail, evidence: head.evidence };
    if (own(baseScripts, name) === undefined) {
      return {
        ...failed,
        status: "fail",
        detail:
          'New verification script failed, and the base has no "' + name + '": ' + head.detail,
      };
    }
    if (expand(baseScripts, name, true) === null) {
      return {
        ...failed,
        status: "warn",
        detail:
          head.detail +
          ". The base script is not a safe verification script, so it was not run to compare.",
      };
    }
    const basePlan = runner ? { script: name } : planFor(basePm, name, dir);
    const base = baseFromCacheOrRun(
      options.baseline,
      options.baselineDir,
      rev,
      "verify\0" + TestPlans.key(basePlan),
      () => runTestsAtBase(options.cwd, rev, basePlan, options.timeoutMs, runner),
    );
    return compare(row.id, row.label, head, base);
  });
}

function compare(
  id: CheckRow["id"],
  label: string,
  head: Extract<TestRun, { ran: true }>,
  base: ReturnType<typeof baseFromCacheOrRun>,
): CheckRow {
  const note = base.cached ? " Compared with a cached baseline for this base." : "";
  const row = { id, label, detail: head.detail + note, evidence: head.evidence };
  const before = base.run;
  if (before === null || !before.ran) {
    return {
      ...row,
      status: "warn",
      detail: head.detail + ". The base could not be run to compare." + note,
    };
  }
  if (head.timedOut) {
    const detail = head.detail.replace(/\.$/, "");
    return before.timedOut
      ? {
          ...row,
          status: "warn",
          detail:
            "Timed out, not blamed on this change: " +
            detail +
            ", and the base did not finish either." +
            note,
        }
      : {
          ...row,
          status: "fail",
          detail: detail + ", and the base finished in that time." + note,
        };
  }
  if (!before.passed)
    return {
      ...row,
      status: "warn",
      detail: "Already failing before this change: " + head.detail + note,
    };
  return {
    ...row,
    status: "fail",
    detail: "Passed on the base, failed on this change: " + head.detail + note,
  };
}
