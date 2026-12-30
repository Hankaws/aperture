import { PrivacyModePolicy } from "@/lib/security/privacy-mode";
import { loadProjectMemorySnapshot } from "./memory-store.server";
import { memoryTask } from "./subject";
import type { MemoryContextReceipt } from "./memory-receipt";
import { withAccountRunFence } from "./account-run-fence.server";
import { budgetHost, projectWindow } from "./budget.server";
import { spendingHost, type Bill } from "./spending";
import { retryingHost } from "./provider-retry";
import { secondModelHost } from "./second-model";
import { currentSecondModel } from "./second-model-store";
import { journaledHost, sameMemory, type StepJournal } from "./journal";
/**
 * The agent loop as the server runs it: its model clients, its sandbox, and
 * the account's MCP servers. The loop itself is `loop.ts`, shared with the
 * browser, which runs it for a model on the person's own machine.
 */
import { complete, completeStreaming, modelOf, type CompletionCfg } from "./complete.server";
import type { AgentStreamEvent } from "./events";
import { measuredHost, newMeter, type Meter } from "./figures";
import { runLoop, type LoopHost } from "./loop";
import { tsParseCheck } from "@/lib/workspace/ts-parse";
import { TSC_LIMITS } from "@/lib/workspace/tsc-core";
import { serverTs } from "@/lib/workspace/typescript.server";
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
  parser: async () => tsParseCheck(await serverTs()),
  language: async () => {
    const ts = await serverTs();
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
  /**
   * Called when the run has cost something, even if it then fails or is stopped: without
   * a bill for the model it was started with, with one for the project's second model.
   */
  onSpend?: (second?: Bill) => void;
  /** Cents this request has spent that its account does not show yet. */
  owed?: () => number;
  /** Adds up what the run uses. Without one, the result of `runAgentLoop` says it. */
  meter?: Meter;
  /** For a job that another server may have to finish, or that one already started. */
  resume?: {
    journal: StepJournal;
    ranSeconds: number;
    /** What an earlier server already counted: the job's own model, and the second one. */
    charged: boolean;
    secondCharged: boolean;
  };
};

/** Which model a call goes to, for the figures of its run. A replay has none. */
const askedOf = ({ provider, model = "" }: CompletionCfg) =>
  provider === "custom" || provider === "replay"
    ? { provider: "custom" as const, model }
    : { provider, model: modelOf(provider) };

/**
 * The run's models. Each has its price, the project's budget and its own retries; the
 * project's second one, if there is one, goes on where the first cannot.
 */
function modelHost(
  cfg: ServerLoopCfg,
  projectId: string | undefined,
  deadline: number,
  meter: Meter,
  emit: (event: AgentStreamEvent) => void = () => undefined,
): LoopHost {
  const { userId, resume } = cfg;
  const paid = (host: LoopHost, spent: () => void, charged?: boolean) =>
    retryingHost(
      budgetHost(
        spendingHost(measuredHost(host, meter, askedOf), spent),
        userId,
        projectId,
        charged,
      ),
      deadline,
      (text) => emit({ type: "status", text }),
    );
  const first = paid(SERVER_HOST, () => cfg.onSpend?.(), resume?.charged);
  if (!userId || !projectId) return first;
  return secondModelHost(
    first,
    {
      chosen: async () => {
        const { getSql } = await import("@/lib/db");
        return currentSecondModel(await getSql(), userId, projectId);
      },
      open: async (source, sending) => {
        const { resolveModel } = await import("@/lib/billing/api");
        const model = await resolveModel(userId, source, {
          // A real model that cannot answer is never followed by a recording.
          replay: cfg.provider === "replay",
          counted: resume?.secondCharged,
          owed: cfg.owed?.(),
        });
        if (!model.ok) return { error: model.error };
        const { provider, apiKey, base, hosted, cents } = model;
        const host: LoopHost = {
          ...SERVER_HOST,
          complete: (...args) => (sending(), complete(...args)),
          completeStreaming: (...args) => (sending(), completeStreaming(...args)),
        };
        return {
          cfg: { provider, apiKey, base, model: model.model },
          host: paid(host, () => cfg.onSpend?.({ hosted, cents }), resume?.secondCharged),
        };
      },
    },
    deadline,
    (text) => emit({ type: "note", text }),
  );
}

async function policyFor(input: AgentInput, cfg: ServerLoopCfg) {
  return (
    cfg.executionPolicy ?? (await loadProjectExecutionPolicy(cfg.userId, input.projectId ?? null))
  );
}

async function runAgentLoopInScope(input: AgentInput, cfg: ServerLoopCfg): Promise<AgentResult> {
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
      ? await loadProjectMemorySnapshot(cfg.userId, input.projectId, input.mode, memoryTask(input))
      : undefined;
  const projectContext = cfg.projectContext ?? snapshot?.context ?? "";
  const memoryReceipt = cfg.projectContext === undefined ? snapshot?.receipt : cfg.memoryReceipt;
  const cutoff =
    input.mode === "inline" ? AbortSignal.timeout(Math.max(0, deadline - Date.now())) : undefined;
  const combined = cutoff ? (signal ? AbortSignal.any([signal, cutoff]) : cutoff) : signal;
  const meter = cfg.meter ?? newMeter();
  const paid = modelHost(cfg, input.projectId, deadline, meter);
  const host = resume ? journaledHost(paid, resume.journal) : paid;
  const receiptHolds = !resume || (await sameMemory(resume.journal, memoryReceipt));
  const result = await withAccountRunFence(cfg.userId, combined, (runSignal) =>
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
  return { ...result, figures: meter.models() };
}

async function runAgentLoopStreamingInScope(
  input: AgentInput,
  cfg: ServerLoopCfg,
  emit: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<AgentResult> {
  const executionPolicy = await policyFor(input, cfg);
  const deadline = await projectWindow(cfg.userId, input.projectId, cfg.deadline ?? turnDeadline());
  const snapshot =
    cfg.projectContext === undefined
      ? await loadProjectMemorySnapshot(cfg.userId, input.projectId, input.mode, memoryTask(input))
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
      modelHost(cfg, input.projectId, deadline, cfg.meter ?? newMeter(), guardedEmit),
    );
  });
}

/**
 * What Enterprise does not ask a model at all, because the code is the whole question. A rewrite
 * of a selection would put a blind answer in its place, and a review would find nothing.
 */
function withoutCode(input: AgentInput, enterprise: boolean): AgentResult | null {
  if (!enterprise) return null;
  if (input.mode === "inline") return { ok: false, error: PrivacyModePolicy.INLINE_REFUSED };
  if (input.role !== "review") return null;
  return {
    ok: true,
    text: PrivacyModePolicy.REVIEW_SKIPPED,
    traces: [],
    edits: input.pendingEdits ?? [],
  };
}

/**
 * Every server turn runs inside its privacy scope, so the model calls it makes
 * know whether Enterprise spec-only mode applies and which company text to withhold.
 */
export async function runAgentLoop(input: AgentInput, cfg: ServerLoopCfg): Promise<AgentResult> {
  const { PrivacyScope } = await import("@/lib/security/privacy-mode.server");
  const without = withoutCode(input, PrivacyScope.enterpriseNow(input.privacyMode));
  if (without) return without;
  return PrivacyScope.runForAgent(input, () => runAgentLoopInScope(input, cfg));
}

export async function runAgentLoopStreaming(
  input: AgentInput,
  cfg: ServerLoopCfg,
  emit: (event: AgentStreamEvent) => void,
  signal?: AbortSignal,
): Promise<AgentResult> {
  const { PrivacyScope } = await import("@/lib/security/privacy-mode.server");
  const without = withoutCode(input, PrivacyScope.enterpriseNow(input.privacyMode));
  if (without) return without;
  return PrivacyScope.runForAgent(input, () =>
    runAgentLoopStreamingInScope(input, cfg, emit, signal),
  );
}
