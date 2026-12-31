/**
 * Whether the agent did what a task asked, decided without asking the agent: tests it
 * never saw, the project's own tests, and the static checks the editor runs.
 */
import { execFile } from "node:child_process";
import { join } from "node:path";
import ts from "typescript";
import type { NodeRunDone } from "../../runner/node-exec.ts";
import { isTestPath } from "../../runner/tampering.ts";
import { staticChangeChecks } from "../../workspace/static-checks.ts";
import type { TscCache } from "../../workspace/tsc-core.ts";
import { FIXTURES } from "../cases.ts";
import { readLib, runTests } from "../run.ts";
import type { AgentTask } from "./tasks.ts";

type Files = Record<string, string>;

const cache: TscCache = new Map();

/**
 * Runs a bundle in a process of its own that has no environment, so no key, and may read
 * only the runner. Node 22 cannot refuse it the network. An endless loop is ended with it.
 */
export function executeApart(root: string) {
  const runner = join(root, "src/lib/runner");
  const child = join(root, "src/lib/bench/agent/exec-child.ts");
  return (code: string, timeoutMs: number) =>
    new Promise<NodeRunDone>((resolve, reject) => {
      const started = execFile(
        process.execPath,
        [
          "--permission",
          `--allow-fs-read=${runner}/*`,
          `--allow-fs-read=${child}`,
          "--experimental-strip-types",
          "--no-warnings",
          child,
          String(timeoutMs),
        ],
        { cwd: root, env: {}, timeout: timeoutMs + 5_000, killSignal: "SIGKILL" },
        // After a result has arrived, neither call below changes it.
        (error, _stdout, stderr) =>
          reject(
            new Error(
              error?.killed
                ? "The tests did not finish."
                : stderr
                    .trim()
                    .split("\n")
                    .find((line) => /Error/.test(line)) ||
                    error?.message ||
                    "The tests ended without a result.",
            ),
          ),
      );
      let printed = "";
      started.stdout!.on("data", (part: string) => {
        printed += part;
        if (!printed.endsWith("\n")) return;
        try {
          resolve(JSON.parse(printed) as NodeRunDone);
        } catch {
          reject(new Error("The tests' result could not be read."));
        }
        started.kill("SIGKILL");
      });
      // It may be gone before it has read everything; its exit already says so.
      started.stdin!.on("error", () => undefined);
      started.stdin!.end(code);
    });
}

/** What `npm run <script>` says, as the loop's runner reports it. */
export async function runProjectScript(root: string, files: Files, script: string) {
  const run = await runTests(files, executeApart(root), script);
  if (!run.ok) return { text: run.reason, passed: false, ran: false };
  const lines = run.passed
    ? [`${run.pass} passed`]
    : [...run.failures.map((name) => `✖ ${name}`), run.detail];
  return { text: lines.filter(Boolean).join("\n"), passed: run.passed, ran: true };
}

/** Why the task is not finished, one line each. Empty: it is. */
export async function grade(root: string, task: AgentTask, after: Files): Promise<string[]> {
  const before: Files = { ...FIXTURES[task.fixture] };
  const why: string[] = [];
  for (const path of task.removed ?? [])
    if (after[path] !== undefined) why.push(`${path} is still there`);

  const changes = Object.fromEntries(
    Object.entries(after).filter(([path, text]) => before[path] !== text),
  );
  const rows = staticChangeChecks({
    tsc: ts,
    readLib,
    cache,
    before,
    changes,
    deleted: Object.keys(before).filter((path) => after[path] === undefined),
    tests: null,
  });
  for (const row of rows)
    if (["parse", "imports", "types"].includes(row.id) && row.status === "fail")
      why.push(`${row.label}: ${row.detail}`);

  const execute = executeApart(root);
  const known = await runTests(before, execute);
  const knownFailures = new Set(known.ok ? known.failures : []);
  // Which tests run is the project's to say, not the agent's.
  const judged = { ...after, "package.json": before["package.json"]!, ...task.accept };
  const run = await runTests(judged, execute);
  if (!run.ok) return [...why, `The tests could not run: ${run.reason}`];
  const failed = run.failures.filter((name) => !knownFailures.has(name));
  for (const name of failed) why.push(`Failed: ${name}`);
  if (!run.passed && run.failures.length === 0) why.push(`The tests did not run: ${run.detail}`);
  return why;
}

/** Whether a task's own accept tests are new names, so a known failure cannot hide one. */
export const acceptNames = (task: AgentTask) =>
  Object.entries(task.accept).flatMap(([path, text]) =>
    isTestPath(path) ? [...text.matchAll(/\b(?:it|test)\("([^"]+)"/g)].map((m) => m[1]!) : [],
  );
