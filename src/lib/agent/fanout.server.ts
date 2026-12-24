import { loadProjectMemorySnapshot } from "./memory-store.server";
import { memoryTask } from "./subject";
import type { MemoryContextReceipt } from "./memory-receipt";
import { planBuilders, coordinateBuilders, stagedFiles } from "./coordinator";
import { projectWindow } from "./budget.server";
import type { AgentStreamEvent } from "./events";
import { mergeFanoutResults, scopedWorkerInput } from "./fanout";
import { newMeter } from "./figures";
import { runAgentLoopStreaming } from "./loop.server";
import type { AgentInput, AgentResult } from "./types";
import type { CompletionCfg } from "./complete.server";
import type { ModelSource } from "@/lib/billing/plans";
import type { WorkerSpec } from "./crew";
import type { ProposedEdit } from "@/lib/workspace/types";
import { mergeEdits as overlayEdits } from "@/lib/workspace/preview-check";
import { MIN_STEP_MS, timeLeft, turnDeadline } from "./turn-budget";
import type { Bill } from "./spending";

/**
 * `userId` lets a worker run the project's scripts, counted against that account.
 * `deadline`: when the whole turn must wrap up (turn-budget.ts), shared by every worker.
 */
export type WorkerCfg = CompletionCfg & {
  hosted: boolean;
  cents: number;
  userId?: string;
  deadline?: number;
  projectContext?: string;
  memoryReceipt?: MemoryContextReceipt;
};

function applyNotes(edits: ProposedEdit[], noted: ProposedEdit[]): ProposedEdit[] {
  return edits.map((edit) => {
    const seen = new Set(edit.notes?.map((note) => note.id));
    const extra = noted
      .filter((row) => row.path === edit.path)
      .flatMap((row) => row.notes ?? [])
      .filter((note) => {
        if (seen.has(note.id)) return false;
        seen.add(note.id);
        return true;
      });
    return extra.length ? { ...edit, notes: [...(edit.notes ?? []), ...extra] } : edit;
  });
}

/**
 * A worker's input. Workers never hand a run to the browser: their results are
 * merged into one reply, and a run belongs to the reply, not to one worker.
 */
function workerInput(input: AgentInput, worker: WorkerSpec): AgentInput {
  return {
    ...scopedWorkerInput(input, worker),
    browserRuns: undefined,
    approvedScripts: undefined,
  };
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
  /** Each model of each run that cost something, including runs that failed or were stopped. */
  bills: Bill[];
}> {
  // One deadline for the turn: workers, then reviewers, all inside it.
  const deadline = await projectWindow(
    given.userId,
    input.projectId,
    given.deadline ?? turnDeadline(),
  );
  // All stages see the same project revision, even if settings change mid-run.
  const snapshot = await loadProjectMemorySnapshot(
    given.userId,
    input.projectId,
    input.mode,
    memoryTask(input),
  );
  const projectContext = snapshot?.context ?? "";
  const memoryReceipt = snapshot?.receipt;
  const cfg: WorkerCfg = { ...given, deadline, projectContext, memoryReceipt };
  const assignments: WorkerSpec[] = (input.workers ?? [])
    .filter((w) => w.files.length > 0)
    .slice(0, 3);
  // By worker (0 without a crew), then by whether it is the project's second model.
  const settled = new Map<number, Partial<Record<"first" | "second", Bill>>>();
  const charges = () =>
    [...settled.keys()]
      .sort((a, b) => a - b)
      .flatMap((worker) => Object.values(settled.get(worker)!));
  const spending = (worker: number, { hosted, cents }: Bill) => ({
    onSpend: (second?: Bill) => {
      const bill = second ? { second } : { first: { hosted, cents } };
      settled.set(worker, { ...settled.get(worker), ...bill });
    },
    owed: () => charges().reduce((sum, bill) => sum + bill.cents, 0),
  });
  // One for the whole crew: it is one run.
  const meter = newMeter((models) => emit({ type: "figures", models }));
  if (assignments.length === 0) {
    const result = await runAgentLoopStreaming(
      input,
      { ...cfg, ...spending(0, cfg), meter },
      emit,
      signal,
    );
    return { result, turns: 1, bills: charges() };
  }

  const builders = assignments.filter((w) => (w.role ?? "build") === "build");
  const reviewers = assignments.filter((w) => w.role === "review");
  const schedule = planBuilders(builders);
  if (!schedule.ok) {
    emit({ type: "error", error: schedule.error });
    return { result: schedule, turns: 0, bills: [] };
  }
  const n = assignments.length;
  if (!(await afford(n))) {
    const error = `Need ${n} turns for these workers. Confirm a smaller crew or raise the session cap.`;
    emit({ type: "error", error });
    return { result: { ok: false, error }, turns: 0, bills: [] };
  }

  /** The worker's model, and where its cost is written down. */
  async function cfgOf(worker: WorkerSpec) {
    const own = resolveWorker
      ? { ...(await resolveWorker(worker.source)), userId: cfg.userId, deadline }
      : cfg;
    const costs = spending(assignments.indexOf(worker), own);
    return { ...own, projectContext, memoryReceipt, ...costs, meter };
  }

  function forward(tag: string, i: number) {
    return (event: AgentStreamEvent) => {
      if (event.type === "status") emit({ type: "status", text: `${tag} · ${event.text}` });
      if (event.type === "note") emit(event);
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
  const results = await coordinateBuilders(
    builders,
    schedule,
    deadline,
    signal,
    async (i, upstream) => {
      const worker = builders[i]!;
      const workerCfg = await cfgOf(worker);
      if (signal?.aborted || deadline - Date.now() < MIN_STEP_MS)
        return { ok: false, error: "Builder stopped before dispatch." };
      const paths = new Set(upstream.map((e) => e.path));
      const scoped = workerInput(
        {
          ...input,
          workers: undefined,
          role: "build",
          files: stagedFiles(input.files, upstream),
          pendingEdits: input.pendingEdits?.filter(
            (e) => worker.files.includes(e.path) && !paths.has(e.path),
          ),
          focusPaths: [...new Set([...worker.files, ...paths, ...(input.focusPaths ?? [])])],
        },
        worker,
      );
      const result = await runAgentLoopStreaming(
        scoped,
        workerCfg,
        forward(worker.label || worker.files[0]!, i),
        signal,
      );
      return result;
    },
    (text) => emit({ type: "status", text }),
  );
  if (builders.length >= 2) {
    merged = mergeFanoutResults(results, builders, input.approvedPlan ?? []);
  } else if (builders.length === 1) {
    merged = results[0]!;
  } else {
    merged = { ok: true, text: "", traces: [], edits: input.pendingEdits ?? [] };
  }

  if (signal?.aborted)
    return { result: { ok: false, error: "Stopped." }, turns: settled.size, bills: charges() };
  if (!merged.ok) {
    emit({ type: "error", error: merged.error });
    return { result: merged, turns: settled.size, bills: charges() };
  }

  let sharedReceipt: MemoryContextReceipt | undefined = results.flatMap((r) =>
    r.ok && r.memoryReceipt ? [r.memoryReceipt] : [],
  )[0];
  let edits = merged.edits;
  let traces = merged.traces;
  let text = merged.text;
  const issues = results.flatMap((r, i) => {
    const label = builders[i]!.files.join(", ");
    if (!r.ok) return [label + " — " + r.error];
    if (r.question || r.sandboxApproval || r.mcpCalls?.some((c) => c.status === "pending"))
      return [label + " needs user input. Continue with one builder to review the request."];
    if (r.incomplete || r.verify?.status === "failed")
      return [label + " needs review before dependent work can continue."];
    return [];
  });
  if (issues.length) text = [text, ...issues].filter(Boolean).join("\n\n");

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
        const assigned = edits.filter((e) => worker.files.includes(e.path));
        if (!assigned.length) {
          text += "\n\nReview skipped because no assigned edits were staged.";
          continue;
        }
        const workerCfg = await cfgOf(worker);
        if (signal?.aborted || deadline - Date.now() < MIN_STEP_MS) {
          text += "\n\nReview skipped at the turn deadline.";
          break;
        }
        const reviewed = await runAgentLoopStreaming(
          workerInput({ ...input, files, pendingEdits: assigned, workers: undefined }, worker),
          workerCfg,
          forward(tag, index),
          signal,
        );
        if (reviewed.ok) {
          sharedReceipt ??= reviewed.memoryReceipt;
          edits = applyNotes(
            edits,
            reviewed.edits.filter((e) => worker.files.includes(e.path)),
          );
          traces = [...traces, ...reviewed.traces];
          if (reviewed.text.trim())
            text = [text, reviewed.text.trim()].filter(Boolean).join("\n\n");
        } else {
          text += "\n\nReview failed. " + reviewed.error;
        }
      } catch (error) {
        text += "\n\nReview could not start.";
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

  if (signal?.aborted)
    return { result: { ok: false, error: "Stopped." }, turns: settled.size, bills: charges() };
  const result: AgentResult = {
    ok: true,
    text: text || "Done.",
    traces,
    edits,
    plan: "plan" in merged ? merged.plan : input.approvedPlan,
    awaitingBuild: false,
    ...(sharedReceipt ? { memoryReceipt: sharedReceipt } : {}),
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
    ...(result.memoryReceipt ? { memoryReceipt: result.memoryReceipt } : {}),
  });
  if (result.edits.length) emit({ type: "edits", edits: result.edits });
  return { result, turns: settled.size, bills: charges() };
}
