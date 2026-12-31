/**
 * The published CLI: `check` on a local working tree, `hook` for agent stop
 * hooks, and `--help`. The GitHub Action still calls this with no command and
 * reads INPUT_* the way it always has.
 */
import { readFileSync } from "node:fs";
import { hookOutput, isHookAdapter, parseHookInput, type HookAdapter } from "./hook.ts";
import { checkWithRegistry, main, parseOptions, type Result } from "./main.ts";
import { consoleText } from "./report.ts";

export const USAGE = `Aperture Agent Check: open-source, deterministic checks for AI agents' pull requests.

Usage:
  npx aperture-agent-check check [options]
  npx aperture-agent-check hook --adapter <claude|cursor|codex|copilot> [options]
  npx aperture-agent-check --help

Checks the current working tree against a base branch: commits, staged and
unstaged edits, and untracked files. The same checks as the GitHub Action
(parse, imports, types, tests and safety).

Options:
  --base <ref>              Branch, tag or commit to compare against (default: origin/main)
  --cwd <dir>               Project folder (default: the current directory)
  --no-tests                Skip the project's tests
  --test-script <name>      package.json script that runs the tests (default: test)
  --test-command <cmd>      Shell command that runs the tests (default: detected, e.g. "pnpm -r test")
  --test-dir <dir>          Folder the tests run in, relative to --cwd (default: --cwd)
  --timeout-minutes <n>     How long one test run may take (default: 10)
  --fail-on red|never       Exit 1 when a check is red (default: red). never only reports
  --json                    Print the result as JSON on stdout
  --no-registry             Do not look up newly added packages on the npm registry
  --baseline recompute|cache
  --baseline-dir <dir>
  --adapter <name>          hook only: claude, cursor, codex or copilot
  --mode maintainer         Also run the opt-in maintainer reviews (amber, never red)
  --comment                 GitHub Action: legacy trusted-workflow comment opt-in

Exit codes:
  0  clear, or red with --fail-on never
  1  a check is red
  2  the check could not run (bad flags, no git base, or an unexpected error)

A hook sends the agent back once when the check is red, then lets it stop.
Copy-paste configs: https://github.com/Hankaws/aperture/tree/main/packages/agent-check/hooks
`;

const COMMANDS = new Set(["check", "hook", "help"]);

export type JsonPayload = {
  verdict: "red" | "clear";
  exitCode: number;
  text: string;
  meta: Result["meta"];
  rows: Array<{
    id: string;
    label: string;
    status: string;
    detail: string;
    path?: string;
    evidence?: string;
  }>;
};

export function jsonPayload(result: Result): JsonPayload {
  return {
    verdict: result.verdict,
    exitCode: result.exitCode,
    text: result.text || consoleText(result.rows, result.meta),
    meta: result.meta,
    rows: result.rows.map((row) => ({
      id: row.id,
      label: row.label,
      status: row.status,
      detail: row.detail,
      ...(row.path ? { path: row.path } : {}),
      ...(row.evidence ? { evidence: row.evidence } : {}),
    })),
  };
}

export function splitArgv(argv: string[]): { command: string; rest: string[] } {
  const rest = argv.slice();
  if (rest[0] && !rest[0].startsWith("-")) {
    const name = rest[0];
    if (COMMANDS.has(name)) return { command: rest.shift()!, rest };
    throw new Error(`Unknown command "${name}". Try "check" or --help.`);
  }
  return { command: "check", rest };
}

function takeFlag(argv: string[], name: string): string | undefined {
  const at = argv.indexOf(`--${name}`);
  if (at === -1) return undefined;
  const value = argv[at + 1];
  argv.splice(at, value && !value.startsWith("-") ? 2 : 1);
  return value && !value.startsWith("-") ? value : undefined;
}

function stripFlag(argv: string[], name: string): boolean {
  const at = argv.indexOf(`--${name}`);
  if (at === -1) return false;
  argv.splice(at, 1);
  return true;
}

function wantsHelp(command: string, argv: string[]): boolean {
  return command === "help" || argv.includes("--help") || argv.includes("-h");
}

function print(stream: "stdout" | "stderr", text: string): void {
  const out = stream === "stderr" ? process.stderr : process.stdout;
  out.write(text.endsWith("\n") ? text : `${text}\n`);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function runCheck(argv: string[], env: NodeJS.ProcessEnv): Promise<number> {
  const json = stripFlag(argv, "json");
  if (!json) return main(argv, env);
  try {
    const result = await checkWithRegistry(parseOptions(argv, env));
    print("stdout", `${JSON.stringify(jsonPayload(result), null, 2)}\n`);
    return result.exitCode;
  } catch (error) {
    print("stdout", `${JSON.stringify({ error: errorMessage(error), exitCode: 2 }, null, 2)}\n`);
    return 2;
  }
}

function readStdin(provided?: string): string {
  if (provided !== undefined) return provided;
  if (process.stdin.isTTY) return "";
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

export async function runHook(
  argv: string[],
  env: NodeJS.ProcessEnv,
  stdin?: string,
): Promise<number> {
  const rest = argv.slice();
  const adapterFlag = takeFlag(rest, "adapter");
  if (!adapterFlag || !isHookAdapter(adapterFlag)) {
    print("stderr", `hook needs --adapter ${["claude", "cursor", "codex", "copilot"].join("|")}.`);
    return 2;
  }
  const adapter: HookAdapter = adapterFlag;
  const input = parseHookInput(readStdin(stdin));
  let result: Result;
  try {
    result = await checkWithRegistry(parseOptions(rest, env));
  } catch (error) {
    // Same one-time send-back as a red check: the agent can often fix this
    // (fetch the base, or pass --base). A second attempt on the same turn stops.
    result = {
      rows: [],
      meta: { changed: 0, deleted: 0, notChecked: [] },
      verdict: "red",
      exitCode: 2,
      text: `Aperture Agent Check: ${errorMessage(error)}`,
    };
  }
  const output = hookOutput(adapter, result, input);
  if (output.stdout) print("stdout", output.stdout);
  if (output.stderr) print("stderr", output.stderr);
  return output.exitCode;
}

/** Entry the published binary and the tests call. */
export async function run(argv: string[], env: NodeJS.ProcessEnv, stdin?: string): Promise<number> {
  let command: string;
  let rest: string[];
  try {
    ({ command, rest } = splitArgv(argv));
  } catch (error) {
    print("stderr", errorMessage(error));
    return 2;
  }
  if (wantsHelp(command, rest)) {
    print("stdout", USAGE);
    return 0;
  }
  if (command === "hook") return runHook(rest, env, stdin);
  return runCheck(rest, env);
}
