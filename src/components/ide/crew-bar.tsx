import { captureTeam, restoreTeam } from "@/lib/agent/project-team";
import { isSecretPath } from "@/lib/security/redact";
import { ProjectTeams } from "./project-teams";
import type { Ref } from "react";
import { planBuilders } from "@/lib/agent/coordinator";
import { useEffect, useState } from "react";
import { useLatest } from "@/lib/use-keyed-async";
import { Check, Plus, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  workerLabel,
  addWorker,
  availableSeats,
  canConfirm,
  dropWorker,
  offeredSeats,
  proposeWorkers,
  selectedSeats,
  toggleWorkerRole,
  type WorkerSpec,
} from "@/lib/agent/crew";
import { answersFromReplay } from "@/lib/agent/own-model";
import { runsRefusal } from "@/lib/billing/cost";
import type { ModelSource } from "@/lib/billing/plans";
import type { AccountSnapshot } from "@/lib/billing/api";
import { cn } from "@/lib/utils";
import { useIdeUi } from "@/lib/ui-store";
import { useWorkspace } from "@/lib/workspace/store";
import type { PlanEntry } from "@/lib/workspace/types";

/** The seats there are, and those at work: the crew the person chose, or the model picked beside the box. */
export function useCrew(account: AccountSnapshot | null | undefined, source: ModelSource) {
  const crewIds = useIdeUi((s) => s.crewIds);
  const replay = useIdeUi((s) => answersFromReplay(s.aiMode, s.aiAccount, source));
  const seats = availableSeats(account, replay);
  return { seats, crew: selectedSeats(seats, crewIds, source), crewIds, replay };
}

export function CrewBar({
  account,
  source,
}: {
  account: AccountSnapshot | null | undefined;
  /** The model picked beside the box. */
  source: ModelSource;
}) {
  const { seats, crew, crewIds, replay } = useCrew(account, source);
  const setCrew = useIdeUi((s) => s.setCrew);
  const atWork = crew.map((seat) => seat.id);
  const shown = offeredSeats(seats, atWork).filter((s) => s.ready || crewIds.includes(s.id));
  if (replay) return null;
  if (source === "local")
    return (
      <p className="text-xs text-subtle">
        A model on this computer works alone. For a crew, pick one of your keys.
      </p>
    );
  return (
    <div className="flex min-w-0 items-center gap-1 overflow-x-auto">
      <Users className="size-3.5 shrink-0 text-subtle" />
      {shown.map((seat) => {
        const on = atWork.includes(seat.id);
        return (
          <button
            key={seat.id}
            type="button"
            disabled={!seat.ready}
            title={seat.hint}
            onClick={() =>
              setCrew(on ? atWork.filter((id) => id !== seat.id) : [...atWork, seat.id])
            }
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
  source,
  disabled,
  onConfirm,
  onSingle,
  confirmRef,
}: {
  confirmRef?: Ref<HTMLButtonElement>;
  plan: PlanEntry[];
  account: AccountSnapshot | null | undefined;
  /** The model picked beside the box. */
  source: ModelSource;
  disabled?: boolean;
  onConfirm: (workers: WorkerSpec[]) => void;
  onSingle: () => void;
}) {
  const projectId = useWorkspace((s) => s.projectId);
  const { seats: allSeats, crew: seats, replay } = useCrew(account, source);
  const files = useWorkspace((s) => s.fileList);
  const suggested = proposeWorkers(plan, files, seats);
  // Content too: a step reworded before Build it keeps its id.
  const planKey = plan.map((p) => `${p.id}:${p.content}`).join("|");
  const seatKey = seats.map((s) => `${s.id}:${s.label}`).join("|");
  const [customized, setCustomized] = useState(false);
  const [workers, setWorkers] = useState<WorkerSpec[]>(suggested);

  // Re-propose when the plan or the crew changes (a seat toggled in the crew
  // bar, or the account loading after first paint), not on every file edit,
  // which would wipe the user's Build/Review toggles mid-review.
  const inputs = useLatest({ plan, files, seats });
  useEffect(() => {
    const { plan, files, seats } = inputs.current;
    setCustomized(false);
    setWorkers(proposeWorkers(plan, files, seats));
  }, [planKey, seatKey, inputs]);

  // The server refuses with the same words. A recorded run costs nothing.
  const refusal = replay ? null : runsRefusal(account ?? null, source, workers.length);
  const builders = workers.filter((w) => w.role !== "review");
  const schedule = planBuilders(builders);
  const valid = workers.every(
    (worker) =>
      worker.files.every((path) => files.includes(path)) &&
      allSeats.some((seat) => seat.kind === "model" && seat.ready && seat.source === worker.source),
  );
  let confirmed = workers;
  let problem = "";
  if (customized && schedule.ok && valid && workers.length >= 2) {
    try {
      confirmed = restoreTeam(captureTeam("Current crew", workers), plan, files, allSeats);
    } catch (error) {
      problem = error instanceof Error ? error.message : "Check worker assignments.";
    }
  }
  function assign(index: number, paths: string[]) {
    setCustomized(true);
    setWorkers((current) =>
      current.map((entry, j) => {
        if (j !== index) return entry;
        const seat = allSeats.find((s) => s.kind === "model" && s.source === entry.source);
        return {
          ...entry,
          files: paths,
          label: seat ? workerLabel(seat, paths, entry.role) : entry.label,
        };
      }),
    );
  }
  const ok = canConfirm(workers) && schedule.ok && valid && !problem;

  return (
    <div className="mx-2 mb-2 max-h-[40vh] overflow-y-auto rounded-xl border border-border bg-bg px-3 py-2">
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
      {projectId && account && (
        <ProjectTeams
          key={JSON.stringify([projectId, planKey, seatKey])}
          projectId={projectId}
          workers={workers}
          plan={plan}
          files={files}
          seats={allSeats}
          onLoad={(next) => {
            setCustomized(true);
            setWorkers(next);
          }}
        />
      )}
      {!valid && (
        <p role="alert" className="text-xs">
          A file or model is unavailable. Check the team before confirming.
        </p>
      )}
      {workers.length === 0 ? (
        <p className="mt-2 text-xs text-subtle">
          One builder, or add a worker to split files across the crew.
        </p>
      ) : (
        <ul className="mt-2 space-y-1">
          {workers.map((worker, i) => (
            <li key={i}>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  className="h-6 shrink-0 rounded-md border border-border px-1.5 text-xs font-medium uppercase tracking-wide text-subtle hover:text-fg"
                  onClick={() => setWorkers((w) => toggleWorkerRole(w, i, allSeats))}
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
              {projectId && (
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer py-1">Model and files</summary>
                  <select
                    aria-label={`Model for worker ${i + 1}`}
                    value={worker.source}
                    className="min-h-8 w-full rounded-md border border-border bg-bg px-2 text-fg"
                    onChange={(event) => {
                      const seat = allSeats.find(
                        (s) => s.kind === "model" && s.ready && s.source === event.target.value,
                      );
                      if (seat)
                        setWorkers((current) =>
                          current.map((entry, index) =>
                            index === i
                              ? {
                                  ...entry,
                                  source: seat.source,
                                  label: workerLabel(seat, entry.files, entry.role),
                                }
                              : entry,
                          ),
                        );
                    }}
                  >
                    {offeredSeats(allSeats, [worker.source])
                      .filter((s) => s.kind === "model" && s.ready)
                      .map((s) => (
                        <option key={s.id} value={s.source}>
                          {s.label}
                        </option>
                      ))}
                  </select>
                  <ul className="break-all py-1 font-mono">
                    {worker.files.map((path) => (
                      <li key={path} className="flex items-center justify-between gap-1">
                        <span>{path}</span>
                        <button
                          className="min-h-7 min-w-7 shrink-0"
                          type="button"
                          aria-label={`Unassign ${path} from worker ${i + 1}`}
                          onClick={() =>
                            assign(
                              i,
                              worker.files.filter((f) => f !== path),
                            )
                          }
                        >
                          <X className="mx-auto size-3" />
                        </button>
                      </li>
                    ))}
                  </ul>
                  <select
                    aria-label={`Assign file to worker ${i + 1}`}
                    value=""
                    disabled={worker.files.length >= 12}
                    onChange={(e) => {
                      if (e.target.value) assign(i, [...worker.files, e.target.value]);
                    }}
                    className="min-h-8 w-full rounded-md border border-border bg-bg px-2 text-fg"
                  >
                    <option value="">Add project file</option>
                    {files
                      .filter((path) => !worker.files.includes(path) && !isSecretPath(path))
                      .map((path) => (
                        <option key={path} value={path}>
                          {path}
                        </option>
                      ))}
                  </select>
                </details>
              )}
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
      {problem && (
        <p role="alert" className="text-xs">
          {problem}
        </p>
      )}
      {!schedule.ok && (
        <p role="alert" className="mt-2 text-xs text-fg">
          {schedule.error}
        </p>
      )}
      {account && refusal && workers.length > 0 && (
        <p className="mt-2 text-xs text-fg">{refusal}</p>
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
          ref={confirmRef}
          data-team-active={customized ? "yes" : "no"}
          disabled={disabled || Boolean(refusal) || !ok}
          onClick={() => onConfirm(confirmed)}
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
