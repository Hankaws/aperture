import type { AgentStreamEvent } from "./events";
import { mergeFanoutResults, scopedWorkerInput } from "./fanout";
import { runAgentLoopStreaming } from "./loop.server";
import type { AgentInput, AgentResult } from "./types";
import type { CompletionCfg } from "./complete.server";
import type { ModelSource } from "@/lib/billing/plans";
import type { WorkerSpec } from "./crew";
import type { ProposedEdit } from "@/lib/workspace/types";
import { mergeEdits as overlayEdits } from "@/lib/workspace/preview-check";
import { MIN_STEP_MS, timeLeft, turnDeadline } from "./turn-budget";

/**
 * `userId` lets a worker run the project's scripts, counted against that account.
 * `deadline`: when the whole turn must wrap up (turn-budget.ts), shared by every worker.
 */
export type WorkerCfg = CompletionCfg & {
  hosted: boolean;
  cents: number;
  userId?: string;
  deadline?: number;
};

function applyNotes(edits: ProposedEdit[], noted: ProposedEdit[]): ProposedEdit[] {
  return edits.map((edit) => {
    const extra = noted.filter((row) => row.path === edit.path).flatMap((row) => row.notes ?? []);
    return extra.length ? { ...edit, notes: [...(edit.notes ?? []), ...extra] } : edit;
  });
}

/**
 * A worker's input. Workers never hand a run to the browser: their results are
 * merged into one reply, and a run belongs to the reply, not to one worker.
 */
function workerInput(input: AgentInput, worker: WorkerSpec): AgentInput {
  return { ...scopedWorkerInput(input, worker), browserRuns: undefined };
}

export async function runComposerStreaming(
  input: AgentInput,
  given: WorkerCfg,
  emit: (event: AgentStreamEvent) => void,
  signal: AbortSignal | undefined,
  afford: (n: number) => boolean | Promise<boolean>,
  resolveWorker?: (source: ModelSource | undefined) => Promise<WorkerCfg>,
): Promise<{
  result: AgentResult;
  turns: number;
  /** Each run that cost something, including those that failed or were stopped. */
  bills: Array<{ hosted: boolean; cents: number }>;
}> {
  // One deadline for the turn: workers, then reviewers, all inside it.
  const deadline = given.deadline ?? turnDeadline();
  const cfg: WorkerCfg = { ...given, deadline };
  const assignments: WorkerSpec[] = (input.workers ?? [])
    .filter((w) => w.files.length > 0)
    .slice(0, 3);
  if (assignments.length === 0) {
    const bills: Array<{ hosted: boolean; cents: number }> = [];
    const onSpend = () => {
      bills[0] = { hosted: cfg.hosted, cents: cfg.cents };
    };
    const result = await runAgentLoopStreaming(input, { ...cfg, onSpend }, emit, signal);
    return { result, turns: 1, bills };
  }

  const builders = assignments.filter((w) => (w.role ?? "build") === "build");
  const reviewers = assignments.filter((w) => w.role === "review");
  const n = assignments.length;
  if (!(await afford(n))) {
    const error = `Need ${n} turns for these workers. Confirm a smaller crew or raise the session cap.`;
    emit({ type: "error", error });
    return { result: { ok: false, error }, turns: 0, bills: [] };
  }

  const spent = new Map<WorkerSpec, { hosted: boolean; cents: number }>();
  const bills = () => [...spent.values()];
  const charged = (worker: WorkerSpec, bill: WorkerCfg) => ({
    ...bill,
    onSpend: () => {
      spent.set(worker, { hosted: bill.hosted, cents: bill.cents });
    },
  });

  async function cfgOf(worker: WorkerSpec): Promise<WorkerCfg> {
    if (!resolveWorker) return cfg;
    const resolved = await resolveWorker(worker.source);
    return { ...resolved, userId: cfg.userId, deadline };
  }

  function forward(tag: string, i: number) {
    return (event: AgentStreamEvent) => {
      if (event.type === "status") emit({ type: "status", text: `${tag} · ${event.text}` });
      if (event.type === "trace") {
        emit({
          type: "trace",
          trace: {
            ...event.trace,
            id: `w${i}_${event.trace.id}`,
            name: `${tag} · ${event.trace.name}`,
          },
        });
      }
    };
  }

  emit({
    type: "status",
    text: reviewers.length
      ? `${builders.length} builder${builders.length === 1 ? "" : "s"}${builders.length ? " then " : ""}${reviewers.length} review`
      : `Building ${builders.length} workers`,
  });

  let merged: Awaited<ReturnType<typeof mergeFanoutResults>> | AgentResult;
  if (builders.length >= 2) {
    const results = await Promise.all(
      builders.map(async (worker, i) => {
        const tag = worker.label || worker.files[0] || `worker ${i + 1}`;
        try {
          const workerCfg = await cfgOf(worker);
          return runAgentLoopStreaming(
            workerInput(input, worker),
            charged(worker, workerCfg),
            forward(tag, i),
            signal,
          );
        } catch (error) {
          return {
            ok: false as const,
            error: error instanceof Error ? error.message : "Worker failed to start",
          };
        }
      }),
    );
    merged = mergeFanoutResults(results, builders, input.approvedPlan ?? []);
  } else if (builders.length === 1) {
    const worker = builders[0]!;
    const tag = worker.label || "Build";
    try {
      const workerCfg = await cfgOf(worker);
      merged = await runAgentLoopStreaming(
        workerInput(input, worker),
        charged(worker, workerCfg),
        forward(tag, 0),
        signal,
      );
    } catch (error) {
      merged = {
        ok: false,
        error: error instanceof Error ? error.message : "Worker failed to start",
      };
    }
  } else {
    merged = { ok: true, text: "", traces: [], edits: input.pendingEdits ?? [] };
  }

  if (signal?.aborted)
    return { result: { ok: false, error: "Stopped." }, turns: n, bills: bills() };
  if (!merged.ok) {
    emit({ type: "error", error: merged.error });
    return { result: merged, turns: n, bills: bills() };
  }

  let edits = merged.edits;
  let traces = merged.traces;
  let text = merged.text;

  if (reviewers.length) {
    const staged = overlayEdits(
      Object.fromEntries(input.files.map((file) => [file.path, file.content])),
      edits,
    );
    const files = Object.entries(staged).map(([path, content]) => ({ path, content }));
    for (let i = 0; i < reviewers.length; i += 1) {
      if (signal?.aborted) break;
      // A review needs at least one model step; with less time left the change goes out unreviewed.
      const left = timeLeft(deadline);
      if (left !== null && left < MIN_STEP_MS) {
        text = [text, "Review skipped: this turn reached its time limit."]
          .filter(Boolean)
          .join("\n\n");
        break;
      }
      const worker = reviewers[i]!;
      const tag = worker.label || "Review";
      const index = builders.length + i;
      try {
        const workerCfg = await cfgOf(worker);
        const reviewed = await runAgentLoopStreaming(
          workerInput({ ...input, files, pendingEdits: edits, workers: undefined }, worker),
          charged(worker, workerCfg),
          forward(tag, index),
          signal,
        );
        if (reviewed.ok) {
          edits = applyNotes(edits, reviewed.edits);
          traces = [...traces, ...reviewed.traces];
          if (reviewed.text.trim())
            text = [text, reviewed.text.trim()].filter(Boolean).join("\n\n");
        }
      } catch (error) {
        traces = [
          ...traces,
          {
            id: `w${index}_err`,
            name: tag,
            args: {},
            resultPreview: error instanceof Error ? error.message : "Review failed",
            ms: 0,
          },
        ];
      }
    }
  }

  const result: AgentResult = {
    ok: true,
    text: text || "Done.",
    traces,
    edits,
    plan: "plan" in merged ? merged.plan : input.approvedPlan,
    awaitingBuild: false,
    // One builder checked every edit here; parallel builders each checked only their own.
    ...("verify" in merged && merged.verify && builders.length === 1
      ? { verify: merged.verify }
      : {}),
  };
  emit({
    type: "done",
    text: result.text,
    traces: result.traces,
    edits: result.edits,
    plan: result.plan,
    awaitingBuild: false,
    ...(result.verify ? { verify: result.verify } : {}),
  });
  if (result.edits.length) emit({ type: "edits", edits: result.edits });
  return { result, turns: n, bills: bills() };
}
