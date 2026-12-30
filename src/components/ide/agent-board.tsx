import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Columns2, History, LayoutGrid, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useIdeUi } from "@/lib/ui-store";
import { jobMemoryReceipt } from "@/lib/jobs/memory-receipt";
import { MemoryReceipt } from "./memory-receipt";
import { RunFiguresLine } from "./run-figures";
import { figuresLine } from "@/lib/agent/figures-text";
import { endedFigures, jobOpened, openJobInComposer } from "@/lib/jobs/open-job";
import type { JobRecord } from "@/lib/jobs/types";
import { listJobEvents, retryJob } from "@/lib/jobs/api";
import type { JobEventRecord } from "@/lib/jobs/types";
import {
  boardRuns,
  comparable,
  compareFiles,
  pick,
  twoOf,
  diffRows,
  STAGES,
  type BoardRun,
  type RunFile,
  type RunStage,
} from "@/lib/workspace/board";
import { activeCopyOf, keepSet, namedCopies, openCopyIds, runNames } from "@/lib/workspace/copies";
import { useWorkspace } from "@/lib/workspace/store";
import { boardStage, type BackgroundRun } from "@/lib/agent/background";
import { attemptFiles, groupsOf, groupStage, rankAttempts, someOpened } from "@/lib/agent/best-of";
import { BackgroundCard, CheckDots } from "./background-runs";
import { openRun as openAttempt } from "./open-background-run";
import { BestOfCard } from "./best-of-card";
import { useVisibleBackgroundRuns } from "@/lib/agent/use-background-runs";
import { useModal } from "@/components/ui/use-modal";

function ago(ts: number): string {
  const sec = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (sec < 45) return "just now";
  if (sec < 3600) return `${Math.floor(sec / 60)}m ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

type CheckState = "running" | "clear" | "failed" | null | undefined;

/** Show a run where its work is: the staged files in the editor, otherwise its reply in Composer. */
function openRun(run: BoardRun) {
  const ws = useWorkspace.getState();
  const reviewing = run.stage === "review";
  if (reviewing) ws.setActiveCopy(run.copyId);
  const first = run.files.find((file) => file.status === "pending");
  if (reviewing && first) ws.openFile(first.path);
  useIdeUi.getState().setBoardOpen(false);
  useIdeUi.setState({ chatOpen: true, mobilePane: reviewing ? "editor" : "agent" });
  requestAnimationFrame(() => {
    document
      .querySelector(`[data-message-id="${CSS.escape(run.focusId)}"]`)
      ?.scrollIntoView({ block: "center" });
  });
}

function openJob(job: JobRecord) {
  if (!openJobInComposer(job)) return;
  useIdeUi.getState().setBoardOpen(false);
  useIdeUi.setState({ chatOpen: true, mobilePane: "agent" });
}

function jobStage(job: JobRecord): RunStage {
  if (job.status === "queued" || job.status === "running") return "working";
  if (job.status === "paused") return "needs-you";
  if (job.status === "done" && (job.edits?.length ?? 0) > 0) return "review";
  return "done";
}

function jobStatus(job: JobRecord): string {
  if (job.status === "queued") return "Queued in the background";
  if (job.status === "running") return "Running in the background";
  if (job.status === "paused") return "Paused — resume it from the Composer jobs tray";
  if (job.status === "failed")
    return job.savedSteps
      ? `Failed — retry goes on after ${job.savedSteps} finished ${job.savedSteps === 1 ? "step" : "steps"}`
      : "Failed — retry available";
  if (job.status === "stopped") return "Stopped";
  const n = job.edits?.length ?? 0;
  return n > 0 ? `${n} ${n === 1 ? "file" : "files"} ready to open` : "Finished with no changes";
}

const CHECK_LABEL = {
  running: "Checks running",
  clear: "Checks clear",
  failed: "A check is red",
} as const;

function CheckChip({ state }: { state: CheckState }) {
  if (!state) return <span className="text-subtle">Open to run the checks</span>;
  return (
    <span
      className={cn(
        state === "failed" && "text-danger",
        state === "clear" && "text-ok",
        state === "running" && "text-muted",
      )}
    >
      {CHECK_LABEL[state]}
    </span>
  );
}

function RunCard({ run, checks }: { run: BoardRun; checks: CheckState }) {
  const added = run.files.reduce((n, file) => n + file.added, 0);
  const removed = run.files.reduce((n, file) => n + file.removed, 0);
  return (
    <li>
      <button
        type="button"
        data-run-id={run.id}
        onClick={() => openRun(run)}
        className="w-full rounded-xl border border-border bg-elevated p-3 text-left transition-colors hover:border-fg/30 focus-visible:border-fg/40"
      >
        <p className="line-clamp-2 text-sm text-fg">{run.title}</p>
        <p
          className={cn(
            "mt-1 line-clamp-2 text-xs text-muted",
            run.stage === "working" && "shimmer-text",
          )}
        >
          {run.status}
        </p>
        <p className="mt-2 flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-subtle">
          <span>{run.agent}</span>
          <span>{ago(run.startedAt)}</span>
          {run.more > 0 && <span className="tabular-nums">{run.more + 1} requests</span>}
          {run.plan.total > 0 && (
            <span className="tabular-nums">
              plan {run.plan.done}/{run.plan.total}
            </span>
          )}
          {run.files.length > 0 && (
            <span className="tabular-nums">
              {run.files.length} {run.files.length === 1 ? "file" : "files"}{" "}
              <span className="text-ok">+{added}</span>{" "}
              <span className="text-danger">−{removed}</span>
            </span>
          )}
          {run.automaticTurns > 0 && (
            <span title="Turns the editor sent itself: test results handed back, the automatic fix">
              {run.automaticTurns} automatic {run.automaticTurns === 1 ? "turn" : "turns"}
            </span>
          )}
        </p>
        {run.figures && run.stage !== "working" && (
          <p className="mt-0.5 break-words text-xs text-subtle tabular-nums">
            {figuresLine(run.figures)}
          </p>
        )}
        {run.stage === "review" && (
          <p className="mt-1.5 text-xs">
            <CheckChip state={checks} />
          </p>
        )}
      </button>
    </li>
  );
}

function JobCard({ job }: { job: JobRecord }) {
  const projectId = useWorkspace((s) => s.projectId);
  const receipt = jobMemoryReceipt(job, projectId);
  const stage = jobStage(job);
  const body = (
    <>
      <p className="line-clamp-2 text-sm text-fg">{job.instruction}</p>
      <p
        className={cn(
          "mt-1 line-clamp-2 text-xs text-muted",
          stage === "working" && "shimmer-text",
        )}
      >
        {jobStatus(job)}
      </p>
      <p className="mt-2 text-xs text-subtle">
        {job.agentName ?? "Aperture"} · background · {ago(Date.parse(job.createdAt))}
      </p>
      {job.error && (
        <p className="mt-2 line-clamp-3 whitespace-pre-wrap rounded-md bg-danger/5 px-2 py-1.5 text-xs text-danger">
          {job.error}
        </p>
      )}
    </>
  );
  return (
    <li>
      {stage === "review" ? (
        <button
          type="button"
          onClick={() => openJob(job)}
          className="w-full rounded-xl border border-dashed border-border bg-elevated/40 p-3 text-left transition-colors hover:border-fg/30"
        >
          {body}
        </button>
      ) : (
        <div className="rounded-xl border border-dashed border-border bg-bg p-3">
          {body}
          {job.status === "done" && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="mt-2 pointer-coarse:h-11"
              onClick={() => openJob(job)}
            >
              Open
            </Button>
          )}
          {(job.status === "failed" || job.status === "stopped") && (
            <Button
              size="sm"
              variant="outline"
              className="mt-2 h-7 pointer-coarse:h-11"
              onClick={async () => {
                try {
                  const next = await retryJob({
                    data: { id: job.id, projectId: job.projectId },
                  });
                  useIdeUi.getState().setBoardJobs(next);
                  toast.success("Job queued again");
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : "Could not retry job");
                }
              }}
            >
              Retry job
            </Button>
          )}
        </div>
      )}
      <RunFiguresLine figures={endedFigures(job)} />
      <MemoryReceipt receipt={receipt} projectId={projectId} />
    </li>
  );
}

function DiffBlock({ file }: { file: RunFile | null }) {
  if (!file) return <p className="px-3 py-2 text-xs text-subtle">Not changed in this run.</p>;
  if (file.edit.trimmed)
    return <p className="px-3 py-2 text-xs text-subtle">Diff not kept after reload.</p>;
  const rows = diffRows(file.edit.oldText, file.edit.newText);
  return (
    <pre className="aperture-scroll max-h-72 overflow-auto px-0 py-1 font-mono text-xs leading-relaxed">
      {rows.map((row, i) =>
        row.type === "gap" ? (
          <div key={i} className="px-3 text-subtle">
            ··· {row.lines} unchanged {row.lines === 1 ? "line" : "lines"}
          </div>
        ) : (
          <div
            key={i}
            className={cn(
              "px-3 whitespace-pre",
              row.type === "add" && "bg-ok/10 text-ok",
              row.type === "del" && "bg-danger/10 text-danger",
              row.type === "eq" && "text-muted",
            )}
          >
            {row.type === "add" ? "+ " : row.type === "del" ? "− " : "  "}
            {row.text || " "}
          </div>
        ),
      )}
    </pre>
  );
}

function RunPicker({
  runs,
  names,
  value,
  onChange,
  label,
}: {
  runs: BoardRun[];
  names: Map<string, string>;
  value: string;
  onChange: (id: string) => void;
  label: string;
}) {
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="h-8 pointer-coarse:h-11 w-full min-w-0 rounded-md border border-border bg-bg px-2 text-sm text-fg"
    >
      {runs.map((run) => (
        <option key={run.id} value={run.id}>
          {names.get(run.id)}
        </option>
      ))}
    </select>
  );
}

function Compare({
  runs,
  pair,
  onPair,
  checksFor,
}: {
  runs: BoardRun[];
  pair: [string, string];
  onPair: (pair: [string, string]) => void;
  checksFor: (run: BoardRun) => CheckState;
}) {
  const [left, right] = twoOf(runs, pair);
  const rows = compareFiles(left, right);
  const messages = useWorkspace((s) => s.messages);
  const copies = useWorkspace((s) => s.copies);
  const names = runNames(runs, namedCopies({ messages, copies }));
  const files = useWorkspace((s) => s.files);
  const sides = [
    { run: left, other: right, side: 0, label: "Left run" },
    { run: right, other: left, side: 1, label: "Right run" },
  ] as const;
  /** What becomes of the other run once this one is applied. */
  const then = (run: BoardRun, other: BoardRun) => {
    if (run.copyId === other.copyId) return "Waits together with the other run: Apply writes both.";
    const { drops } = keepSet({ messages, copies, files, activeCopyId: run.copyId });
    return drops.some((drop) => drop.id === other.copyId)
      ? "Keeping it drops the other run's changes."
      : "The other run's changes go on waiting.";
  };
  return (
    <div className="aperture-scroll min-h-0 flex-1 overflow-y-auto">
      <p className="mb-3 text-xs text-muted">
        Both runs have staged changes. Review one in the editor.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {sides.map(({ run, other, side, label }) => (
          <div key={label} className="min-w-0 rounded-xl border border-border bg-bg p-3">
            <RunPicker
              runs={runs}
              names={names}
              value={run.id}
              onChange={(id) => onPair(pick([left.id, right.id], side, id))}
              label={label}
            />
            <p className="mt-2 text-xs text-muted">
              {run.agent} · {run.status} · <CheckChip state={checksFor(run)} />
            </p>
            <Button size="sm" className="mt-2 pointer-coarse:h-11" onClick={() => openRun(run)}>
              Review this one
            </Button>
            <p className="mt-2 text-xs text-muted">{then(run, other)}</p>
          </div>
        ))}
      </div>
      <ul className="mt-3 space-y-3">
        {rows.map((row) => (
          <li key={row.path} className="overflow-hidden rounded-xl border border-border">
            <p className="truncate border-b border-border bg-elevated px-3 py-1.5 font-mono text-xs text-fg">
              {row.path}
            </p>
            <div className="grid divide-border md:grid-cols-2 md:divide-x max-md:divide-y">
              <div className="min-w-0">
                <p className="px-3 pt-1.5 text-xs text-subtle md:hidden">{names.get(left.id)}</p>
                <DiffBlock file={row.left} />
              </div>
              <div className="min-w-0">
                <p className="px-3 pt-1.5 text-xs text-subtle md:hidden">{names.get(right.id)}</p>
                <DiffBlock file={row.right} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Two attempts of one Best of 3, file by file, each with its place in the ranking. */
function AttemptCompare({
  group,
  pair,
  onPair,
}: {
  group: BackgroundRun[];
  pair: [string, string];
  onPair: (pair: [string, string]) => void;
}) {
  const ranked = rankAttempts(group).ranked.filter((a) => a.files > 0);
  const two = twoOf(
    ranked.map((a) => a.run),
    pair,
  );
  const [left, right] = two.map((run) => ranked.find((a) => a.run === run)!) as [
    (typeof ranked)[number],
    (typeof ranked)[number],
  ];
  const rows = compareFiles({ files: attemptFiles(left.run) }, { files: attemptFiles(right.run) });
  const same = rankAttempts([left.run, right.run]).ranked.some((a) => a.sameAs);
  const sides = [
    { a: left, side: 0, label: "Left attempt" },
    { a: right, side: 1, label: "Right attempt" },
  ] as const;
  const name = (index: number | undefined) => `Attempt ${(index ?? 0) + 1}`;
  return (
    <div className="aperture-scroll min-h-0 flex-1 overflow-y-auto">
      <p className="mb-3 text-xs text-muted">
        {group[0]!.instruction} · ranked by the checks. Open one to review and apply it; the others
        stay on the board until you discard them.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {sides.map(({ a, side, label }) => (
          <div key={label} className="min-w-0 rounded-xl border border-border bg-bg p-3">
            <select
              aria-label={label}
              value={a.run.id}
              onChange={(e) => onPair(pick([left.run.id, right.run.id], side, e.target.value))}
              className="h-8 pointer-coarse:h-11 w-full min-w-0 rounded-md border border-border bg-bg px-2 text-sm text-fg"
            >
              {ranked.map((option) => (
                <option key={option.run.id} value={option.run.id}>
                  {option.rank}. {name(option.run.group?.index)}
                </option>
              ))}
            </select>
            <p className="mt-2 text-xs text-muted">{a.reason}</p>
            {a.run.checks && (
              <div className="mt-1.5">
                <CheckDots rows={a.run.checks.filter((row) => row.status !== "skip")} />
              </div>
            )}
            <Button
              size="sm"
              className="mt-2 pointer-coarse:h-11"
              onClick={() => openAttempt(a.run)}
            >
              {a.rank === 1 && !someOpened(group) ? "Open the best" : "Open this one"}
            </Button>
          </div>
        ))}
      </div>
      {same && <p className="mt-3 text-sm text-fg">Both attempts made the same change.</p>}
      <ul className="mt-3 space-y-3">
        {rows.map((row) => (
          <li key={row.path} className="overflow-hidden rounded-xl border border-border">
            <p className="truncate border-b border-border bg-elevated px-3 py-1.5 font-mono text-xs text-fg">
              {row.path}
            </p>
            <div className="grid divide-border md:grid-cols-2 md:divide-x max-md:divide-y">
              <div className="min-w-0">
                <p className="px-3 pt-1.5 text-xs text-subtle md:hidden">
                  {name(left.run.group?.index)}
                </p>
                <DiffBlock file={row.left} />
              </div>
              <div className="min-w-0">
                <p className="px-3 pt-1.5 text-xs text-subtle md:hidden">
                  {name(right.run.group?.index)}
                </p>
                <DiffBlock file={row.right} />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Every Composer run in this workspace, and background jobs, by where each
 * stands: working, waiting on you, staged for review, or done. Two staged
 * runs can be compared side by side. It starts anew each time it is opened: a
 * comparison is left behind with the board it was made on.
 */
export function AgentBoard() {
  const open = useIdeUi((s) => s.boardOpen);
  return open ? <Board /> : null;
}

function Board() {
  const focusId = useIdeUi((s) => s.boardFocusId);
  const setOpen = useIdeUi((s) => s.setBoardOpen);
  const boardJobs = useIdeUi((s) => s.boardJobs);
  const checkState = useIdeUi((s) => s.checkHint?.state);
  const messages = useWorkspace((s) => s.messages);
  const running = useWorkspace((s) => s.agentRunning);
  const activeCopyId = useWorkspace((s) => s.activeCopyId);
  const projectId = useWorkspace((s) => s.projectId);
  const jobs = boardJobs.filter((job) => job.projectId === projectId);
  const [pair, setPair] = useState<[string, string] | null>(null);
  const [attemptPair, setAttemptPair] = useState<[string, string] | null>(null);
  const [eventsOpen, setEventsOpen] = useState(false);
  const [events, setEvents] = useState<JobEventRecord[]>([]);
  const background = useVisibleBackgroundRuns();

  useEffect(() => {
    let current = true;
    void listJobEvents({ data: { projectId } })
      .then((rows) => {
        if (current) setEvents(rows);
      })
      .catch(() => {
        if (current) setEvents([]);
      });
    return () => {
      current = false;
    };
  }, [projectId]);

  const runs = useMemo(() => {
    const liveId = running
      ? ([...messages].reverse().find((m) => m.role === "assistant")?.id ?? null)
      : null;
    return boardRuns(messages, liveId);
  }, [messages, running]);
  const shownCopy = useMemo(
    () => activeCopyOf(openCopyIds(messages.flatMap((m) => m.edits ?? [])), activeCopyId),
    [messages, activeCopyId],
  );

  const modal = useModal<HTMLDivElement>(() => setOpen(false));
  useEffect(() => {
    if (!focusId) return;
    document
      .querySelector(`[data-run-id="${CSS.escape(focusId)}"]`)
      ?.scrollIntoView({ block: "nearest" });
    useIdeUi.getState().setBoardFocusId(null);
  }, [focusId, runs]);

  const staged = comparable(runs);
  // The checks run for the change on screen: the one review run, or the copy the review strip shows.
  const checksFor = (run: BoardRun): CheckState =>
    staged.length === 1 || (run.copyId ?? null) === shownCopy ? checkState : null;
  const shownJobs = jobs.filter((job) => !(job.status === "done" && jobOpened(job, messages)));
  const jobStats = {
    active: jobs.filter((job) => job.status === "queued" || job.status === "running").length,
    paused: jobs.filter((job) => job.status === "paused").length,
    completed: jobs.filter((job) => job.status === "done").length,
    attention: jobs.filter((job) => job.status === "failed" || job.status === "stopped").length,
  };
  // A Best of 3 is one card; its attempts are not shown again on their own.
  const plain = background.filter((run) => !run.group);
  const groups = groupsOf(background);
  const attemptGroup = attemptPair
    ? groups.find((group) => group.some((run) => run.id === attemptPair[0]))
    : undefined;
  const comparingAttempts =
    attemptPair !== null &&
    attemptGroup !== undefined &&
    rankAttempts(attemptGroup).ranked.filter((a) => a.files > 0).length >= 2;
  const comparing = (pair !== null && staged.length >= 2) || comparingAttempts;
  const total = runs.length + shownJobs.length + plain.length + groups.length;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        className="absolute inset-0 bg-bg/70"
        onClick={() => setOpen(false)}
      />
      <div
        ref={modal.ref}
        {...modal.dialogProps}
        aria-labelledby="agent-board-title"
        className="relative z-10 flex h-[min(88vh,820px)] w-full max-w-6xl flex-col rounded-2xl border border-border bg-elevated p-4 outline-none"
      >
        <div className="mb-3 flex items-center gap-2">
          {comparing ? (
            <Button
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              aria-label="Back to the board"
              onClick={() => {
                setPair(null);
                setAttemptPair(null);
              }}
            >
              <ArrowLeft className="size-4" />
            </Button>
          ) : (
            <LayoutGrid className="size-4 text-subtle" aria-hidden />
          )}
          <h2 id="agent-board-title" className="min-w-0 flex-1 truncate text-base font-medium">
            {comparingAttempts ? "Compare attempts" : comparing ? "Compare runs" : "Agent board"}
            {!comparing && (
              <span className="ml-2 text-sm font-normal text-subtle">
                {total} {total === 1 ? "run" : "runs"}
              </span>
            )}
          </h2>
          {!comparing && (
            <Button
              size="sm"
              variant="ghost"
              className="pointer-coarse:h-11"
              onClick={() => setEventsOpen((value) => !value)}
              aria-expanded={eventsOpen}
              aria-label={eventsOpen ? "Hide activity history" : "Show activity history"}
            >
              <History className="size-3.5" />
              <span className="max-sm:hidden">Activity ({events.length})</span>
            </Button>
          )}
          {!comparing && (
            <Button
              size="sm"
              variant="outline"
              className="pointer-coarse:h-11"
              disabled={staged.length < 2}
              title={staged.length < 2 ? "Compare needs two runs with staged changes" : undefined}
              onClick={() => setPair([staged[0]!.id, staged[1]!.id])}
            >
              <Columns2 className="size-3.5" />
              <span className="max-sm:sr-only">Compare</span>
            </Button>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-label="Close the board"
            onClick={() => setOpen(false)}
          >
            <X className="size-4" />
          </Button>
        </div>
        {!comparing && jobs.length > 0 && (
          <section
            aria-label="Project activity summary"
            className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {[
              { label: "Active", value: jobStats.active, detail: "Queued or running" },
              { label: "Paused", value: jobStats.paused, detail: "Waiting to resume" },
              { label: "Completed", value: jobStats.completed, detail: "Finished jobs" },
              { label: "Needs attention", value: jobStats.attention, detail: "Failed or stopped" },
            ].map((item) => (
              <div key={item.label} className="rounded-lg border border-border bg-bg px-3 py-2">
                <p className="text-[0.65rem] tracking-wide text-subtle uppercase">{item.label}</p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-fg">{item.value}</p>
                <p className="text-[0.65rem] text-muted">{item.detail}</p>
              </div>
            ))}
          </section>
        )}
        {!comparing && eventsOpen && (
          <section
            aria-label="Recent job activity"
            className="mb-3 max-h-44 overflow-y-auto rounded-xl border border-border bg-bg p-3"
          >
            <h3 className="mb-2 text-xs font-medium text-fg">Recent project activity</h3>
            {events.length === 0 ? (
              <p className="text-xs text-subtle">No recorded job activity in this project yet.</p>
            ) : (
              <ol className="space-y-2">
                {events.map((event) => (
                  <li key={event.id} className="flex min-w-0 items-center gap-2 text-xs">
                    <span className="w-16 shrink-0 text-subtle">
                      {new Date(event.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-muted">
                      {event.event.charAt(0).toUpperCase() + event.event.slice(1)}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-subtle">
                      {event.jobId.slice(-8)}
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        )}
        {comparingAttempts ? (
          <AttemptCompare group={attemptGroup!} pair={attemptPair!} onPair={setAttemptPair} />
        ) : comparing ? (
          <Compare runs={staged} pair={pair!} onPair={setPair} checksFor={checksFor} />
        ) : total === 0 ? (
          <p className="rounded-xl border border-border bg-bg px-3 py-4 text-sm text-muted">
            No runs yet. Ask Composer for a change: each request shows up here, from its plan to the
            files it applied.
          </p>
        ) : (
          <div className="aperture-scroll grid min-h-0 flex-1 content-start gap-3 overflow-y-auto md:grid-cols-4 md:content-stretch md:overflow-hidden">
            {STAGES.map((stage) => {
              const here = runs.filter((run) => run.stage === stage.id);
              const herejobs = shownJobs.filter((job) => jobStage(job) === stage.id);
              const herebg = plain.filter((run) => boardStage(run) === stage.id);
              const heregroups = groups.filter((group) => groupStage(group) === stage.id);
              const count = here.length + herejobs.length + herebg.length + heregroups.length;
              return (
                <section
                  key={stage.id}
                  aria-label={stage.label}
                  className="flex flex-col rounded-xl bg-elevated/60 p-2 md:min-h-0"
                >
                  <h3 className="mb-2 flex items-center justify-between px-1 text-[0.65rem] tracking-[0.14em] text-subtle uppercase">
                    {stage.label}
                    <span className="tabular-nums">{count}</span>
                  </h3>
                  {count === 0 ? (
                    <p className="px-1 pb-1 text-xs text-subtle">Nothing here.</p>
                  ) : (
                    <ul className="aperture-scroll space-y-2 md:min-h-0 md:overflow-y-auto">
                      {here.map((run) => (
                        <RunCard key={run.id} run={run} checks={checksFor(run)} />
                      ))}
                      {heregroups.map((group) => (
                        <BestOfCard
                          key={group[0]!.group!.id}
                          group={group}
                          onCompare={setAttemptPair}
                        />
                      ))}
                      {herebg.map((run) => (
                        <BackgroundCard key={run.id} run={run} />
                      ))}
                      {herejobs.map((job) => (
                        <JobCard key={job.id} job={job} />
                      ))}
                    </ul>
                  )}
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
