/**
 * The agent benchmark: each task goes through the real agent loop, as Composer runs it
 * (a plan turn, then a build turn with that plan approved and the project's tests to run),
 * and is then graded on the files it left. `scripts/agent-bench.mjs` is the command.
 */
import {
  complete,
  completeStreaming,
  modelOf,
  type CompletionCfg,
} from "../../agent/complete.server.ts";
import { measuredHost, newMeter } from "../../agent/figures.ts";
import { runLoop } from "../../agent/loop.ts";
import type { AgentInput, AgentResult } from "../../agent/types.ts";
import type { ProviderId } from "../../billing/plans.ts";
import {
  Budget,
  BudgetSpent,
  runnerHost,
  type Model,
} from "../../../../packages/aperture-bot/src/model.ts";
import { FIXTURES } from "../cases.ts";
import { grade, runProjectScript } from "./grade.ts";
import type { AgentTask } from "./tasks.ts";

export type TaskResult = {
  id: string;
  finished: boolean;
  /** Why not, one line each. */
  why: string[];
  modelCalls: number;
  /** Times it changed its edits after staging some. */
  retries: number;
  inputTokens: number;
  outputTokens: number;
  ms: number;
};

const EDITS = new Set(["propose_edit", "rename_symbol", "move_file", "delete_file"]);

/**
 * A real provider, held to an amount of money: at the price it gives with a reply, or else
 * its list price. `over` says why no further call may start, once none may.
 */
export function paidModel(provider: ProviderId, maxUsd: number) {
  const meter = newMeter();
  const measured = measuredHost({ complete, completeStreaming }, meter, () => ({
    provider,
    model: modelOf(provider),
  }));
  const spent = () => meter.models().reduce((sum, { usd }) => sum + (usd ?? 0), 0);
  const over = () => {
    if (meter.models().some(({ usd, unreported }) => usd === null || unreported > 0))
      return "Stopped: the provider did not say what a call used, so the limit cannot be kept.";
    if (spent() < maxUsd) return "";
    return `Stopped at the limit: $${spent().toFixed(2)} of $${maxUsd.toFixed(2)} used.`;
  };
  const model: Model = async (...args) => {
    if (over()) throw new BudgetSpent(over());
    return measured.complete(...args);
  };
  return { model, spent, over };
}

export async function runTask(
  root: string,
  task: AgentTask,
  cfg: CompletionCfg,
  model: Model,
): Promise<TaskResult> {
  return runFixtureTask(root, task, cfg, model, FIXTURES[task.fixture], (after) =>
    grade(root, task, after),
  );
}

/** The same bounded agent loop for an independently versioned fixture and grader.
 * The original runTask keeps its existing inputs and original grader. */
export async function runFixtureTask(
  root: string,
  task: Pick<AgentTask, "id" | "ask">,
  cfg: CompletionCfg,
  model: Model,
  fixture: Readonly<Record<string, string>>,
  judge: (after: Record<string, string>) => Promise<string[]>,
): Promise<TaskResult> {
  const started = Date.now();
  const before: Record<string, string> = { ...fixture };
  const budget = new Budget(Infinity);
  let edited = 0;
  // A turn that has staged edits can end well without its next call, so remember our limit.
  let stopped = "";
  const counted: Model = async (...args) => {
    const reply = await model(...args);
    if (reply.tool_calls?.some((call) => EDITS.has(call.function.name))) edited += 1;
    return reply;
  };
  const inner = runnerHost(counted, budget);
  const host = {
    ...inner,
    completeStreaming: async (...args: Parameters<typeof inner.completeStreaming>) => {
      try {
        return await inner.completeStreaming(...args);
      } catch (error) {
        if (error instanceof BudgetSpent) stopped = error.message;
        throw error;
      }
    },
    runScript: (_owner: string, files: Record<string, string>, script: string) =>
      runProjectScript(root, files, script),
  };
  const turn = (more: Partial<AgentInput>): Promise<AgentResult> =>
    runLoop(
      {
        mode: "composer",
        instruction: task.ask,
        history: [],
        files: Object.entries(before).map(([path, content]) => ({ path, content })),
        unattended: true,
        ...more,
      },
      { ...cfg, userId: "bench" },
      () => undefined,
      undefined,
      host,
    );

  let out = await turn({ phase: "plan" });
  if (out.ok) out = await turn({ phase: "build", approvedPlan: out.plan });
  const after = { ...before };
  if (out.ok)
    for (const edit of out.edits) {
      if (edit.deleted) delete after[edit.path];
      else after[edit.path] = edit.newText;
    }
  const why = out.ok ? await judge(after) : [out.error];
  if (stopped && !why.includes(stopped)) why.unshift(stopped);
  return {
    id: task.id,
    finished: why.length === 0,
    why,
    modelCalls: budget.calls,
    retries: Math.max(0, edited - 1),
    inputTokens: budget.input,
    outputTokens: budget.output,
    ms: Date.now() - started,
  };
}

export { PROVIDERS, isProvider } from "../../billing/plans.ts";
export { scriptedModel } from "./scripted.ts";
export { AGENT_TASKS } from "./tasks.ts";
