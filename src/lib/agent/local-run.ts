import { getProjectMemory } from "./memory-api";
import { prepareMemoryContext } from "./memory-receipt";
import { memoryTask } from "./subject";
/**
 * One Composer turn on a model on the person's own machine, run in this tab.
 * The same loop the server runs, with this tab's model client: events go to
 * the same handler a server stream feeds, so the chat cannot tell them apart.
 */
import { askCode, tsParse } from "@/lib/workspace/tsc";
import type { AgentStreamEvent } from "./events";
import { measuredHost, newMeter } from "./figures";
import { localFailure, localHost, readLocalModel } from "./local-model";
import { runLoop } from "./loop";
import { retryingHost } from "./provider-retry";
import { getProjectExecutionPolicy } from "@/lib/projects/api";
import { DEFAULT_PROJECT_EXECUTION_POLICY, HELD_EXECUTION_POLICY } from "./execution-policy";
import type { AgentInput, AgentResult } from "./types";

const NOT_SET = "Set up a model on this computer first: Settings → Models → This computer.";

export async function runLocalResult(
  input: AgentInput,
  emit: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<AgentResult> {
  const model = readLocalModel();
  if (!model) return { ok: false, error: NOT_SET };
  if (input.workers?.length) {
    // A crew splits a build across server workers; a model on this machine builds it alone.
    emit({
      type: "status",
      text: "A crew runs on the server. Your local model builds this alone.",
    });
  }
  try {
    const saved = input.projectId
      ? await getProjectExecutionPolicy({ data: { projectId: input.projectId } })
      : { held: false, ...DEFAULT_PROJECT_EXECUTION_POLICY };
    const executionPolicy = saved?.held ? HELD_EXECUTION_POLICY : saved;
    if (!executionPolicy) return { ok: false, error: "Project not found." };
    const snapshot =
      input.projectId && input.mode !== "inline"
        ? prepareMemoryContext(
            await getProjectMemory({ data: { projectId: input.projectId } }),
            input.projectId,
            memoryTask(input),
            "local",
          )
        : undefined;
    const meter = newMeter((models) => emit({ type: "figures", models }));
    const here = measuredHost(localHost(model), meter, () => ({
      provider: "local",
      model: model.model,
    }));
    const result = await runLoop(
      { ...input, workers: undefined, agentId: null },
      {
        provider: "custom",
        apiKey: "",
        base: model.base,
        model: model.model,
        executionPolicy,
        projectContext: snapshot?.context ?? "",
        memoryReceipt: snapshot?.receipt,
      },
      emit,
      signal,
      // The agent's TypeScript tools ask this tab's compiler, the one the editor uses.
      // The parser's second opinion comes from the same worker.
      retryingHost({ ...here, askCode, parseAsync: tsParse }, null, (text) =>
        emit({ type: "status", text }),
      ),
    );
    return { ...result, figures: meter.models() };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { ok: false, error: localFailure(model.base, window.location.origin, error) };
  }
}

export async function runLocalTurn(
  input: AgentInput,
  emit: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const result = await runLocalResult(input, emit, signal);
  if (!result.ok) emit({ type: "error", error: result.error });
}
