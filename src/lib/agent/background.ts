/**
 * Background runs: Composer tasks that run while you keep working.
 *
 * A run works on a snapshot of the applied files, in this tab, and never
 * touches the thread, your open files or another run's change. When the agent
 * finishes, the editor checks the change (parse, imports, tsc, the tests,
 * stage hooks), sends a red one back to the agent once, and leaves it waiting
 * for review on the agent board. Opening it stages the change as its own run,
 * on the files as they are now (fit.ts), with the usual check strip and Apply.
 *
 * Pure: the state and the rules. background-runner.ts does the work.
 */
import { figuresFrom, type RunFigures } from "./figures.ts";
import { backgroundReceiptsForProject, type BackgroundMemoryReceipt } from "./memory-receipt.ts";
import { restoreRedacted } from "./unredact.ts";
import { fitEdits } from "../workspace/fit.ts";
import type { ModelSource } from "../billing/plans.ts";
import type { AttemptSnap } from "../workspace/attempt.ts";
import type { CheckRow } from "../workspace/checks.ts";
import type { ProposedEdit } from "../workspace/types.ts";

/** At once, in one tab. Each is a model turn, a test run and a compiler pass. */
export const MAX_BACKGROUND_RUNS = 3;
/** Finished runs kept for review. */
export const KEEP_FINISHED = 12;

export type BackgroundState =
  /** The agent is working on it. */
  | "working"
  /** The editor is checking what it staged. */
  | "checking"
  /** A check was red: the agent's one fix. */
  | "fixing"
  /** Finished: waiting for you, with or without a change. */
  | "ready"
  | "failed"
  | "stopped";

export type BackgroundRun = {
  id: string;
  /** What the person asked for. */
  instruction: string;
  /** The workspace it ran in; another project does not show it. */
  workspace: string;
  /** The saved project at launch. Legacy rows predate this field. */
  projectId?: string | null;
  /** Local lineage for a run launched before the first project save. */
  workspaceInstanceId?: string;
  source: ModelSource;
  createdAt: number;
  finishedAt?: number;
  state: BackgroundState;
  /** One live line: what it is doing now, or how it ended. */
  status: string;
  text: string;
  /** A ready run may have one receipt per completed model turn. */
  memoryReceipts?: BackgroundMemoryReceipt[];
  /** What it has used so far, its automatic fix too. */
  figures?: RunFigures;
  /** Staged against the snapshot the run started from. */
  edits: ProposedEdit[];
  /** The checks on the change, once it was checked. */
  checks: CheckRow[] | null;
  /** The one automatic fix was sent. */
  fixed: boolean;
  /** Attempt 1, kept when that fix was sent. Shown if the fix is red too. */
  attempt?: AttemptSnap;
  /** Tool calls made, for the card. */
  steps: number;
  error?: string;
  /** Rules from .aperture/rules the agent was given. */
  rules?: string[];
  /** One attempt of a Best of 3 (best-of.ts): the group, and which attempt (0-based) of how many. */
  group?: { id: string; index: number; of: number };
  /** The tab it works in, by the name of the lock that tab holds. */
  tab?: string;
  /** Its tab closed, or was reloaded, before it finished. */
  cut?: true;
  /** Works in another tab of this browser: shown here, stopped there. Never saved. */
  elsewhere?: true;
};

/** Saved runs use the project ID; unsaved runs use the local workspace's
 * identity, which survives its first save and reload, not another open or import.
 * Old records without a lineage retain their prior (more limited) matching.
 */
export function runMatchesWorkspace(
  run: Pick<BackgroundRun, "workspace" | "projectId" | "workspaceInstanceId">,
  workspace: string,
  projectId: string | null,
  workspaceInstanceId?: string,
): boolean {
  if (run.projectId === undefined) return run.workspace === workspace;
  if (run.projectId === null && run.workspaceInstanceId)
    return run.workspaceInstanceId === workspaceInstanceId;
  if (run.projectId !== projectId) return false;
  return projectId !== null || run.workspace === workspace;
}

/** Visibility is not consent to make a new model request in a different scope.
 * An unassigned run may be reviewed after the first save, but cannot use the
 * newly assigned project's context for an automatic fix.
 */
export function canContinueBackgroundTurn(
  run: Pick<BackgroundRun, "workspace" | "projectId" | "workspaceInstanceId">,
  workspace: string,
  projectId: string | null,
  workspaceInstanceId: string,
): boolean {
  return (
    run.projectId === projectId &&
    runMatchesWorkspace(run, workspace, projectId, workspaceInstanceId)
  );
}

export type BoardStage = "working" | "review" | "done";

export function isLive(run: Pick<BackgroundRun, "state">): boolean {
  return run.state === "working" || run.state === "checking" || run.state === "fixing";
}

export function liveCount(runs: Array<Pick<BackgroundRun, "state">>): number {
  return runs.filter(isLive).length;
}

/** Why another run cannot start now, or null. */
export function startBlocked(runs: Array<Pick<BackgroundRun, "state">>): string | null {
  if (liveCount(runs) >= MAX_BACKGROUND_RUNS) {
    return `${MAX_BACKGROUND_RUNS} background runs are already working. Wait for one to finish, or stop one.`;
  }
  return null;
}

export function pendingEdits(run: Pick<BackgroundRun, "edits">): ProposedEdit[] {
  return run.edits.filter((edit) => edit.status === "pending");
}

/** Where the board shows it: still working, a change to review, or done (failed, stopped, nothing to change). */
export function boardStage(run: BackgroundRun): BoardStage {
  if (isLive(run)) return "working";
  if (run.state === "ready" && pendingEdits(run).length > 0) return "review";
  return "done";
}

/** A red row on the change: it was sent back once and is still red. */
export function redChecks(rows: CheckRow[] | null): CheckRow[] {
  return (rows ?? []).filter((row) => row.status === "fail");
}

/** One line for the card, from the run's state and checks. */
export function readyLine(run: Pick<BackgroundRun, "edits" | "checks" | "fixed">): string {
  const files = new Set(pendingEdits(run).map((edit) => edit.path)).size;
  if (files === 0) return "Finished with no changes.";
  const changed = `${files} ${files === 1 ? "file" : "files"} changed`;
  const red = redChecks(run.checks);
  if (red.length > 0)
    return `${changed}. ${red[0]!.label} is still red${run.fixed ? " after one fix" : ""}.`;
  const warn = (run.checks ?? []).filter((row) => row.status === "warn").length;
  const fixedNote = run.fixed ? " after one fix" : "";
  return warn > 0
    ? `${changed}. Checks clear${fixedNote}; ${warn} already failing before.`
    : `${changed}. Checks clear${fixedNote}.`;
}

/**
 * A run's change as it is staged when the run is opened: as the run made it, since whatever waits is put on the files
 * as they are now, and the person is asked about lines they changed too (fit.ts). `merged` names the files that were
 * changed elsewhere meanwhile.
 */
export function editsToOpen(
  run: Pick<BackgroundRun, "edits">,
  files: Record<string, string>,
): { edits: ProposedEdit[]; merged: string[] } {
  // A run that 0.54.8 or before saved has its edits on the redacted copy of its files. And the
  // removal of a file that is gone already has nothing left to do.
  const edits = restoreRedacted(pendingEdits(run), files).filter(
    (edit) => !edit.deleted || Object.hasOwn(files, edit.path),
  );
  const merged = fitEdits(edits, files).filter((edit) => edit.carried && !edit.clash);
  return { edits, merged: merged.map((edit) => edit.path) };
}

/** What a run was told when the editor's checks were red. */
export function fixInstruction(instruction: string, lookPrompt: string): string {
  return `The editor's checks on your change for "${instruction.slice(0, 200)}" are red.\n${lookPrompt}`;
}

/** Runs as saved in this browser, for this workspace. */
export function readRuns(raw: unknown, workspace?: string): BackgroundRun[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((row): row is BackgroundRun => {
      const run = row as BackgroundRun;
      return (
        Boolean(run) &&
        typeof run.id === "string" &&
        typeof run.instruction === "string" &&
        Array.isArray(run.edits)
      );
    })
    .filter((run) => workspace === undefined || run.workspace === workspace)
    .map((saved: BackgroundRun & { conflicts?: string[] }) => {
      const { conflicts, ...run } = saved;
      // 0.54.8 and before did not open a run whose lines were changed since, and said so here.
      if (conflicts) run.status = readyLine(run);
      const memoryReceipts =
        run.state === "ready"
          ? backgroundReceiptsForProject(run.memoryReceipts, run.projectId)
          : undefined;
      return { ...run, memoryReceipts, figures: figuresFrom(run.figures) };
    });
}

/** A run that was working when its tab closed did not finish: it says so, rather than spin forever. */
export function cutOff(run: BackgroundRun): BackgroundRun {
  if (!isLive(run)) return run;
  return {
    ...run,
    state: "stopped",
    status: "Stopped: the tab closed before it finished.",
    finishedAt: run.finishedAt ?? Date.now(),
    cut: true,
  };
}

/**
 * What one tab saves. Every tab of this browser shares one list, so each writes only what is its own: the runs it
 * started, and those it took off the board. The rest stays as the other tabs last saved it.
 */
export function runsToSave(
  saved: BackgroundRun[],
  here: BackgroundRun[],
  own: ReadonlySet<string>,
  gone: ReadonlySet<string>,
): BackgroundRun[] {
  const mine = here.filter((run) => own.has(run.id));
  return runsToKeep(
    [...mine, ...saved.filter((run) => !own.has(run.id) && !gone.has(run.id))].sort(newestFirst),
  );
}

/**
 * What one tab shows: its own runs, and the others as saved. A finished run of its own that another tab took off the
 * board (it was in the list `before`) goes here too.
 */
export function runsToShow(
  saved: BackgroundRun[],
  here: BackgroundRun[],
  own: ReadonlySet<string>,
  gone: ReadonlySet<string>,
  before: BackgroundRun[] = [],
): BackgroundRun[] {
  const ids = (runs: BackgroundRun[]) => new Set(runs.map((run) => run.id));
  const [now, then] = [ids(saved), ids(before)];
  const mine = here.filter(
    (run) => own.has(run.id) && (isLive(run) || now.has(run.id) || !then.has(run.id)),
  );
  const others = saved
    .filter((run) => !own.has(run.id) && !gone.has(run.id))
    .map((run) =>
      isLive(run) ? { ...run, status: "Working in another tab.", elsewhere: true as const } : run,
    );
  return [...mine, ...others].sort(newestFirst);
}

function newestFirst(a: BackgroundRun, b: BackgroundRun): number {
  return b.createdAt - a.createdAt;
}

/** The runs worth saving: every live one, and the latest finished ones. */
export function runsToKeep(runs: BackgroundRun[]): BackgroundRun[] {
  const finished = runs
    .filter((run) => !isLive(run))
    .sort((a, b) => (b.finishedAt ?? b.createdAt) - (a.finishedAt ?? a.createdAt));
  const keep = new Set(
    [...runs.filter(isLive), ...finished.slice(0, KEEP_FINISHED)].map((run) => run.id),
  );
  return runs.filter((run) => keep.has(run.id));
}
