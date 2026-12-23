import { loadProjectMemorySnapshot } from "./memory-store.server";
import type { MemoryContextReceipt } from "./memory-receipt";
import { withAccountRunFence } from "./account-run-fence.server";
import { budgetHost, projectWindow } from "./budget.server";
import { spendingHost } from "./spending";
import { retryingHost } from "./provider-retry";
import { journaledHost, sameMemory, type StepJournal } from "./journal";
/**
 * The agent loop as the server runs it: its model clients, its sandbox, and
 * the account's MCP servers. The loop itself is `loop.ts`, shared with the
 * browser, which runs it for a model on the person's own machine.
 */
import { complete, completeStreaming, type CompletionCfg } from "./complete.server";
import type { AgentStreamEvent } from "./events";
import { runLoop, type LoopHost } from "./loop";
import { tsParseCheck } from "@/lib/workspace/ts-parse";
import { TSC_LIMITS } from "@/lib/workspace/tsc-core";
import type { AgentInput, AgentResult } from "./types";
import { turnDeadline } from "./turn-budget";
import { loadProjectExecutionPolicy } from "./execution-policy.server";
import type { ProjectExecutionPolicy } from "./execution-policy";

const SERVER_HOST: LoopHost = {
  complete,
  completeStreaming,
  runScript: async (userId, files, script, signal, maxMs, approvalId, projectId) => {
    const { resolveRunner, runScript } = await import("@/lib/sandbox/run.server");
    const { DEFAULT_RUN_MS } = await import("@/lib/sandbox/policy");
    const runner = await resolveRunner();
    // The run's usual timeout, shortened when the turn has less time left than that.
    const timeoutMs = maxMs === undefined ? undefined : Math.min(DEFAULT_RUN_MS, maxMs);
    const result = await runScript(
      { userId, runner, files, signal, approvalId, projectId },
      script,
      timeoutMs,
    );
    return {
      text: result.text,
      passed: result.passed,
      ran: result.ran,
      ...(result.full ? { full: result.full } : {}),
    };
  },
  webFetch: async (url, hosts, signal) => {
    const { fetchPage } = await import("./web-fetch.server");
    return fetchPage(url, hosts, signal);
  },
  mcp: async (userId, files) => {
    const { invokeMcp, mcpToolsFor } = await import("@/lib/mcp/account.server");
    const mcp = await mcpToolsFor(userId, files);
    return {
      note: mcp.note,
      call:
        mcp.servers.length > 0
          ? (server, tool, args) => invokeMcp(mcp.servers, mcp.tools, server, tool, args)
          : null,
    };
  },
  // Loaded only once an edit looks like it does not parse: the compiler is large.
  parser: async () => {
    const mod = await import("typescript");
    return tsParseCheck(mod.default ?? mod);
  },
  language: async () => {
    const mod = await import("typescript");
    const ts = mod.default ?? mod;
    const { serverLibs } = await import("@/lib/workspace/ts-libs.server");
    return {
      ts,
      libs: (options) => serverLibs(ts, options),
      limits: { ...TSC_LIMITS, where: "on the server" },
    };
  },
};

/** `deadline`: when the turn must wrap up (turn-budget.ts); a turn starting now when not given. */
type ServerLoopCfg = CompletionCfg & {
  userId?: string;
  deadline?: number;
  signal?: AbortSignal;
  executionPolicy?: ProjectExecutionPolicy;
  projectContext?: string;
  memoryReceipt?: MemoryContextReceipt;
  /** Called when the run has cost something, even if it then fails or is stopped. */
  onSpend?: () => void;
  /** For a job that another server may have to finish, or that one already started. */
  resume?: { journal: StepJournal; ranSeconds: number; charged: boolean };
};

/** The run's model: what it costs, the project's budget for it, and another try when it is busy. */
function modelHost(
  cfg: ServerLoopCfg,
  projectId: string | undefined,
  deadline: number,
  notify?: (message: string) => void,
): LoopHost {
  const counted = cfg.onSpend ? spendingHost(SERVER_HOST, cfg.onSpend) : SERVER_HOST;
  const budgeted = budgetHost(counted, cfg.userId, projectId, cfg.resume?.charged);
  return retryingHost(budgeted, deadline, notify);
}

async function policyFor(input: AgentInput, cfg: ServerLoopCfg) {
  return (
    cfg.executionPolicy ?? (await loadProjectExecutionPolicy(cfg.userId, input.projectId ?? null))
  );
}

export async function runAgentLoop(input: AgentInput, cfg: ServerLoopCfg): Promise<AgentResult> {
  const { signal, resume, ...completionCfg } = cfg;
  const executionPolicy = await policyFor(input, cfg);
  const deadline = await projectWindow(
    cfg.userId,
    input.projectId,
    cfg.deadline ?? turnDeadline(),
    false,
    resume?.ranSeconds,
  );
  const snapshot =
    cfg.projectContext === undefined
      ? await loadProjectMemorySnapshot(cfg.userId, input.projectId, input.mode, input.instruction)
      : undefined;
  const projectContext = cfg.projectContext ?? snapshot?.context ?? "";
  const memoryReceipt = cfg.projectContext === undefined ? snapshot?.receipt : cfg.memoryReceipt;
  const cutoff =
    input.mode === "inline" ? AbortSignal.timeout(Math.max(0, deadline - Date.now())) : undefined;
  const combined = cutoff ? (signal ? AbortSignal.any([signal, cutoff]) : cutoff) : signal;
  const paid = modelHost(cfg, input.projectId, deadline);
  const host = resume ? journaledHost(paid, resume.journal) : paid;
  const receiptHolds = !resume || (await sameMemory(resume.journal, memoryReceipt));
  return withAccountRunFence(cfg.userId, combined, (runSignal) =>
    runLoop(
      input,
      {
        ...completionCfg,
        executionPolicy,
        deadline,
        projectContext,
        memoryReceipt: receiptHolds ? memoryReceipt : undefined,
      },
      () => undefined,
      runSignal,
      host,
    ),
  );
}

export async function runAgentLoopStreaming(
  input: AgentInput,
  cfg: ServerLoopCfg,
  emit: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<AgentResult> {
  const executionPolicy = await policyFor(input, cfg);
  const deadline = await projectWindow(cfg.userId, input.projectId, cfg.deadline ?? turnDeadline());
  const snapshot =
    cfg.projectContext === undefined
      ? await loadProjectMemorySnapshot(cfg.userId, input.projectId, input.mode, input.instruction)
      : undefined;
  const projectContext = cfg.projectContext ?? snapshot?.context ?? "";
  const memoryReceipt = cfg.projectContext === undefined ? snapshot?.receipt : cfg.memoryReceipt;
  const cutoff =
    input.mode === "inline" ? AbortSignal.timeout(Math.max(0, deadline - Date.now())) : undefined;
  const combined = cutoff ? (signal ? AbortSignal.any([signal, cutoff]) : cutoff) : signal;
  return withAccountRunFence(cfg.userId, combined, (runSignal, revoked) => {
    const guardedEmit = (event: AgentStreamEvent) => {
      if (!revoked?.aborted) emit(event);
    };
    return runLoop(
      input,
      { ...cfg, executionPolicy, deadline, projectContext, memoryReceipt },
      guardedEmit,
      runSignal,
      modelHost(cfg, input.projectId, deadline, (text) => guardedEmit({ type: "status", text })),
    );
  });
}
