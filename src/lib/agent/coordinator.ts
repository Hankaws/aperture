import type { WorkerSpec } from "./crew.ts";
import type { AgentResult, AgentFile } from "./types.ts";
import type { ProposedEdit } from "../workspace/types.ts";
import { MIN_STEP_MS } from "./turn-budget.ts";

export type Schedule =
  { ok: true; waves: number[][]; parent: Map<number, number> } | { ok: false; error: string };

// File paths survive seat changes and reordering. Reviewers never own writes.
export function planBuilders(builders: WorkerSpec[]): Schedule {
  const owner = new Map<string, number>();
  for (const [i, worker] of builders.entries()) {
    for (const path of new Set(worker.files)) {
      if (owner.has(path))
        return {
          ok: false,
          error: `Two builders own ${path}. Choose one owner or use One builder.`,
        };
      owner.set(path, i);
    }
  }
  const parent = new Map<number, number>();
  for (const [i, worker] of builders.entries()) {
    if (!worker.after) continue;
    const dep = owner.get(worker.after);
    if (dep === undefined)
      return { ok: false, error: `No builder owns ${worker.after}. Choose another dependency.` };
    parent.set(i, dep);
  }
  const waiting = new Set(builders.keys());
  const waves: number[][] = [];
  while (waiting.size) {
    const wave = [...waiting].filter((i) => !waiting.has(parent.get(i) ?? -1));
    if (!wave.length)
      return {
        ok: false,
        error: "Circular builder dependency. Set at least one builder in the cycle to Parallel.",
      };
    waves.push(wave);
    for (const index of wave) waiting.delete(index);
  }
  return { ok: true, waves, parent };
}

export function stagedFiles(files: AgentFile[], edits: ProposedEdit[]): AgentFile[] {
  const view = new Map(files.map((f) => [f.path, f.content]));
  for (const e of edits) {
    if (e.status !== "pending") continue;
    if (e.deleted) view.delete(e.path);
    else view.set(e.path, e.newText);
  }
  return Array.from(view, ([path, content]) => ({ path, content }));
}

function ready(result: AgentResult) {
  return (
    result.ok &&
    !result.awaitingBuild &&
    !result.question &&
    !result.sandboxApproval &&
    !result.browserRun &&
    !result.incomplete &&
    (result.verify?.status !== "failed" || result.verify.preexisting) &&
    !result.mcpCalls?.some((c) => c.status === "pending")
  );
}

export async function coordinateBuilders(
  builders: WorkerSpec[],
  schedule: Extract<Schedule, { ok: true }>,
  deadline: number,
  signal: AbortSignal | undefined,
  launch: (index: number, upstream: ProposedEdit[]) => Promise<AgentResult>,
  status: (text: string) => void,
) {
  const results: AgentResult[] = builders.map(() => ({ ok: false, error: "Stopped." }));
  const inherited = new Map<number, ProposedEdit[]>();
  for (const [step, wave] of schedule.waves.entries()) {
    if (signal?.aborted) break;
    status(`Build stage ${step + 1} of ${schedule.waves.length} · ${wave.length} available`);
    await Promise.all(
      wave.map(async (i) => {
        const dep = schedule.parent.get(i);
        if (dep !== undefined && !ready(results[dep]!)) {
          results[i] = {
            ok: false,
            error: `Skipped because ${builders[i]!.after} needs attention.`,
          };
          return;
        }
        if (deadline - Date.now() < MIN_STEP_MS) {
          results[i] = { ok: false, error: "Skipped because the turn deadline is too close." };
          return;
        }
        const upstream = dep === undefined ? [] : (inherited.get(dep) ?? []);
        try {
          const result = await launch(i, upstream);
          if (!result.ok) {
            results[i] = result;
            return;
          }
          const owned = new Set(builders[i]!.files);
          const edits = result.edits.filter((e) => owned.has(e.path));
          const rejected = edits.length !== result.edits.length;
          const unique = new Map<string, ProposedEdit>();
          for (const edit of edits) {
            const prior = unique.get(edit.path);
            if (prior && (prior.newText !== edit.newText || !!prior.deleted !== !!edit.deleted)) {
              results[i] = {
                ok: false,
                error: `Conflicting edits to ${edit.path} were withheld. Run this builder again.`,
              };
              return;
            }
            unique.set(edit.path, edit);
          }
          const accepted = [...unique.values()];
          results[i] = {
            ...result,
            edits: accepted,
            ...(rejected
              ? {
                  incomplete: true,
                  verify: undefined,
                  text:
                    result.text + "\n\nEdits outside this builder's assigned files were withheld.",
                }
              : {}),
          };
          inherited.set(i, [...upstream, ...accepted]);
        } catch (error) {
          results[i] = {
            ok: false,
            error: error instanceof Error ? error.message : "Builder could not start.",
          };
        }
      }),
    );
  }
  return results;
}
