/**
 * The agent benchmark: each task goes through the real agent loop, as Composer runs it
 * (a plan turn, then a build turn with that plan approved and the project's tests to run),
 * and is then graded on the files it left. `scripts/agent-bench.mjs` is the command.
 */
import type { CompletionCfg } from "../../agent/complete.server.ts";
import { runLoop } from "../../agent/loop.ts";
import type { AgentInput, AgentResult } from "../../agent/types.ts";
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
  /** Model calls whose provider did not say what they used: the token counts leave them out. */
  unreported: number;
  ms: number;
};

const EDITS = new Set(["propose_edit", "rename_symbol", "move_file", "delete_file"]);

export async function runTask(
  root: string,
  task: AgentTask,
  cfg: CompletionCfg,
  model: Model,
  maxTokens: number,
): Promise<TaskResult> {
  const started = Date.now();
  const before: Record<string, string> = { ...FIXTURES[task.fixture] };
  const budget = new Budget(maxTokens);
  let edited = 0;
  // The loop reports an error as text, so remember when it was our own limit.
  let outOfTokens = false;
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
        outOfTokens ||= error instanceof BudgetSpent;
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
  const why = out.ok ? await grade(root, task, after) : [out.error];
  if (outOfTokens) why.unshift("Stopped at the token limit.");
  return {
    id: task.id,
    finished: why.length === 0,
    why,
    modelCalls: budget.calls,
    retries: Math.max(0, edited - 1),
    inputTokens: budget.input,
    outputTokens: budget.output,
    unreported: budget.unreported,
    ms: Date.now() - started,
  };
}

export { modelOf } from "../../agent/complete.server.ts";
export { providerModel } from "../../../../packages/aperture-bot/src/model.ts";
export { scriptedModel } from "./scripted.ts";
export { AGENT_TASKS } from "./tasks.ts";

export { EXTRA_TASKS } from "./extra.ts";
