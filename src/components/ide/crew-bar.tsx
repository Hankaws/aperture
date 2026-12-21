import { planBuilders } from "@/lib/agent/coordinator";
import { useEffect, useState } from "react";
import { useLatest } from "@/lib/use-keyed-async";
import { Check, Plus, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  addWorker,
  availableSeats,
  canConfirm,
  dropWorker,
  proposeWorkers,
  selectedSeats,
  toggleWorkerRole,
  type WorkerSpec,
} from "@/lib/agent/crew";
import { quoteRuns } from "@/lib/billing/cost";
import type { AccountSnapshot } from "@/lib/billing/api";
import { cn } from "@/lib/utils";
import { useIdeUi } from "@/lib/ui-store";
import { useWorkspace } from "@/lib/workspace/store";
import type { PlanEntry } from "@/lib/workspace/types";

export function CrewBar({ account }: { account: AccountSnapshot | null | undefined }) {
  const crewIds = useIdeUi((s) => s.crewIds);
  const toggleCrew = useIdeUi((s) => s.toggleCrew);
  const seats = availableSeats(account).filter((s) => s.ready || crewIds.includes(s.id));
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
      <Users className="size-3.5 shrink-0 text-subtle" />
      {seats.map((seat) => {
        const on = crewIds.includes(seat.id);
        return (
          <button
            key={seat.id}
            type="button"
            disabled={!seat.ready}
            title={seat.hint}
            onClick={() => toggleCrew(seat.id)}
            className={cn(
              "h-6 shrink-0 rounded-md border px-1.5 text-xs",
              on && seat.ready
                ? "border-accent/40 bg-elevated text-fg"
                : "border-border text-subtle",
              !seat.ready && "cursor-not-allowed opacity-40",
            )}
            aria-pressed={on}
          >
            {seat.label}
          </button>
        );
      })}
    </div>
  );
}

export function WorkerConfirm({
  plan,
  account,
  quoteSource,
  disabled,
  onConfirm,
  onSingle,
}: {
  plan: PlanEntry[];
  account: AccountSnapshot | null | undefined;
  quoteSource: Parameters<typeof quoteRuns>[1];
  disabled?: boolean;
  onConfirm: (workers: WorkerSpec[]) => void;
  onSingle: () => void;
}) {
  const fileList = useWorkspace((s) => s.fileList);
  const crewIds = useIdeUi((s) => s.crewIds);
  const seats = selectedSeats(availableSeats(account), crewIds);
  const files = fileList;
  const suggested = proposeWorkers(plan, files, seats);
  // Content too: a step reworded before Build it keeps its id.
  const planKey = plan.map((p) => `${p.id}:${p.content}`).join("|");
  const seatKey = seats.map((s) => `${s.id}:${s.ready ? 1 : 0}`).join("|");
  const [workers, setWorkers] = useState<WorkerSpec[]>(suggested);

  // Re-propose when the plan or the crew changes (a seat toggled in the crew
  // bar, or the account loading after first paint), not on every file edit,
  // which would wipe the user's Build/Review toggles mid-review.
  const inputs = useLatest({ plan, files, seats });
  useEffect(() => {
    const { plan, files, seats } = inputs.current;
    setWorkers(proposeWorkers(plan, files, seats));
  }, [planKey, seatKey, inputs]);

  const quote = quoteRuns(account ?? null, quoteSource, Math.max(workers.length, 1));
  const builders = workers.filter((w) => w.role !== "review");
  const schedule = planBuilders(builders);
  const ok = canConfirm(workers) && schedule.ok;

  return (
    <div className="mx-2 mb-2 rounded-xl border border-border bg-bg px-3 py-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs font-medium text-fg">Workers</p>
        <button
          type="button"
          className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-subtle hover:bg-elevated hover:text-fg disabled:opacity-40"
          disabled={disabled || workers.length >= 3}
          onClick={() => setWorkers((w) => addWorker(w, seats, files, plan))}
        >
          <Plus className="size-3" />
          Add
        </button>
      </div>
      <p className="mt-0.5 text-xs text-muted">
        Builders can run together or wait for another builder’s changes. Reviewers run last.
      </p>
      {workers.length === 0 ? (
        <p className="mt-2 text-xs text-subtle">
          One builder, or add a worker to split files across the crew.
        </p>
      ) : (
        <ul className="mt-2 space-y-1">
          {workers.map((worker, i) => (
            <li key={`${worker.label}-${i}`}>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="h-6 shrink-0 rounded-md border border-border px-1.5 text-xs font-medium uppercase tracking-wide text-subtle hover:text-fg"
                  onClick={() => setWorkers((w) => toggleWorkerRole(w, i, seats))}
                >
                  {worker.role === "review" ? "Review" : "Build"}
                </button>
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">
                  {i + 1}. {worker.label}
                </span>
                <button
                  type="button"
                  className="grid size-6 shrink-0 place-items-center rounded-md text-subtle hover:bg-elevated hover:text-fg"
                  aria-label="Remove worker"
                  onClick={() => setWorkers((w) => dropWorker(w, i))}
                >
                  <X className="size-3" />
                </button>
              </div>
              {worker.role !== "review" && (builders.length > 1 || worker.after) && (
                <label className="flex min-w-0 items-center gap-2 py-1 text-xs text-muted">
                  Start
                  <select
                    aria-label={`Start builder ${i + 1}`}
                    className="min-h-8 min-w-0 flex-1 rounded-md border border-border bg-bg px-2 text-fg"
                    value={worker.after ?? ""}
                    onChange={(event) => {
                      const after = event.target.value || undefined;
                      setWorkers((current) =>
                        current.map((entry, index) => (index === i ? { ...entry, after } : entry)),
                      );
                    }}
                  >
                    <option value="">Parallel</option>
                    {worker.after && !builders.some((b) => b.files[0] === worker.after) && (
                      <option value={worker.after}>Choose another builder</option>
                    )}
                    {workers.map((candidate, j) =>
                      i !== j && candidate.role !== "review" && candidate.files[0] ? (
                        <option key={j} value={candidate.files[0]}>
                          After {j + 1} · {candidate.files[0]}
                        </option>
                      ) : null,
                    )}
                  </select>
                </label>
              )}
            </li>
          ))}
        </ul>
      )}
      {!schedule.ok && (
        <p role="alert" className="mt-2 text-xs text-fg">
          {schedule.error}
        </p>
      )}
      {schedule.ok && schedule.waves.length > 1 && (
        <p className="mt-2 text-xs text-muted">
          Build order{" "}
          {schedule.waves
            .map((w) => w.map((i) => workers.indexOf(builders[i]!) + 1).join(" + "))
            .join(" → ")}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-1">
        <Button
          size="sm"
          disabled={disabled || quote.blocked || !ok}
          onClick={() => onConfirm(workers)}
        >
          <Check className="size-3.5" />
          Confirm {workers.length || ""}
        </Button>
        <Button size="sm" variant="ghost" disabled={disabled} onClick={onSingle}>
          One builder
        </Button>
      </div>
    </div>
  );
}
