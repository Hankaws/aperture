/**
 * Runs background runs (background.ts) in this tab: the agent's turns, the
 * editor's checks on what it staged, the one automatic fix, and opening a
 * finished run into Composer.
 *
 * Browser only.
 */
import { create } from "zustand";
import type { ModelSource } from "@/lib/billing/plans";
import { useIdeUi } from "@/lib/ui-store";
import { flushWorkspacePersist, useWorkspace } from "@/lib/workspace/store";
import { place, WAIT_FOR_TURN } from "@/lib/workspace/bring-in";
import { takesBack } from "@/lib/workspace/edits";
import { mergeEdits } from "@/lib/workspace/preview-check";
import { OWN_CHECKS_MS } from "@/lib/workspace/project-checks";
import { isScriptPath } from "@/lib/workspace/syntax-check";
import { isTsPath } from "@/lib/workspace/tsc-core";
import { HOOKS_PATH, hookRunCommand, hooksFor, parseHooks } from "@/lib/workspace/hooks";
import { runHooks } from "@/lib/workspace/hook-runner";
import { planBrowserRun } from "@/lib/runner/plan";
import { compareRuns } from "@/lib/runner/compare";
import {
  changeChecks,
  lookFailures,
  lookPrompt,
  renderEntry,
  type BrowserTests,
  type CheckRow,
  type TscCheck,
} from "@/lib/workspace/checks";
import type { ProposedEdit, VerifyReport } from "@/lib/workspace/types";
import { agentPayload, openAgentStream } from "./run";
import { addUp } from "./figures";
import { restoreRedacted } from "./unredact";
import {
  receiptForProject,
  backgroundReceiptsForProject,
  type MemoryContextReceipt,
  type BackgroundMemoryReceipt,
} from "./memory-receipt";
import { BEST_OF, bestOfBlocked } from "./best-of";
import {
  MAX_BACKGROUND_RUNS,
  canContinueBackgroundTurn,
  cutOff,
  editsToOpen,
  fixInstruction,
  isLive,
  liveCount,
  pendingEdits,
  readyLine,
  readRuns,
  runMatchesWorkspace,
  runsToSave,
  runsToShow,
  startBlocked,
  type BackgroundRun,
} from "./background";

const STORAGE_KEY = "aperture-background-runs";

type Store = { runs: BackgroundRun[] };

export const useBackgroundRuns = create<Store>(() => ({ runs: [] }));

const controllers = new Map<string, AbortController>();
let hydrated = false;
/** The runs this tab started. */
const started = new Set<string>();
/** Those, and the ones it found cut off: it says how they stand. */
const own = new Set<string>();
/** The runs this tab took off the board. */
const gone = new Set<string>();
/** The other tabs this one waits for, to know when their runs are cut off. */
const awaited = new Set<string>();
/** The lock this tab holds for as long as it is open, once it has started a run. */
let tab: string | undefined;

function parse(text: string | null): BackgroundRun[] {
  try {
    return readRuns(JSON.parse(text ?? "[]"));
  } catch {
    return [];
  }
}

function readSaved(): BackgroundRun[] {
  try {
    return parse(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return [];
  }
}

/** A browser without locks (a page that is not served over HTTPS) cannot tell which tabs are open. */
function locks(): LockManager | undefined {
  return typeof window === "undefined" ? undefined : window.navigator?.locks;
}

/** The name of this tab's lock, taken the first time it is asked for. The browser lets go of it with the tab. */
function thisTab(): string | undefined {
  const held = locks();
  if (!tab && held) {
    tab = `aperture-background-${crypto.randomUUID()}`;
    void held.request(tab, () => new Promise(() => {})).catch(() => undefined);
  }
  return tab;
}

/** Shows what other tabs saved, and finds out which of their runs will never finish. */
function takeIn(saved: BackgroundRun[], before?: BackgroundRun[]) {
  const held = locks();
  // Found cut off by a tab that could not tell, and finished all the same: that is how it stands.
  for (const run of saved) if (!isLive(run) && !run.cut && !started.has(run.id)) own.delete(run.id);
  const others = saved.filter((run) => isLive(run) && !own.has(run.id) && !gone.has(run.id));
  const lost = others.filter((run) => !run.tab || !held);
  cut(lost);
  useBackgroundRuns.setState((state) => ({
    runs: runsToShow(saved, state.runs, own, gone, before),
  }));
  if (lost.length > 0) save();
  for (const { tab: other } of others) {
    if (!held || !other || awaited.has(other)) continue;
    awaited.add(other);
    // Ours once that tab is gone. What it saved last may still be on its way here.
    const ended = async () => {
      await new Promise((resolve) => setTimeout(resolve, 150));
      const left = readSaved();
      cut(left.filter((run) => run.tab === other && isLive(run)));
      takeIn(left);
      save();
    };
    void held.request(other, ended).catch(() => undefined);
  }
}

/** Runs whose tab is gone belong to the tab that finds them. */
function cut(runs: BackgroundRun[]) {
  if (runs.length === 0) return;
  const ids = new Set(runs.map((run) => run.id));
  for (const id of ids) own.add(id);
  useBackgroundRuns.setState((state) => ({
    runs: [...runs.map(cutOff), ...state.runs.filter((run) => !ids.has(run.id))],
  }));
}

function save() {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(runsToSave(readSaved(), useBackgroundRuns.getState().runs, own, gone)),
    );
  } catch {
    // Storage full or blocked: the runs still work in this tab, they just do not survive a reload.
  }
}

/** Takes runs off the board, in every tab. */
function drop(ids: string[]) {
  for (const id of ids) gone.add(id);
  useBackgroundRuns.setState((state) => ({ runs: state.runs.filter((run) => !gone.has(run.id)) }));
  save();
}

/** Loads the runs saved in this browser, once per page, and keeps up with the other tabs from then on. */
export function hydrateBackgroundRuns() {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  takeIn(readSaved());
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY && event.key !== null) return;
    const saved = parse(event.newValue);
    takeIn(saved, parse(event.oldValue));
    // Two tabs that save at the same moment: the other one wrote back an older state of a run of this one.
    // Only the tab that started a run insists, or two would go on correcting each other.
    if (saved.some((run) => started.has(run.id) && (get(run.id)?.state ?? run.state) !== run.state))
      save();
  });
}

/** How many run in this tab. The limit is what one tab can carry. */
function working(ws: { name: string; projectId: string | null; workspaceInstanceId: string }) {
  return runsFor(
    useBackgroundRuns.getState().runs,
    ws.name,
    ws.projectId,
    ws.workspaceInstanceId,
  ).filter((run) => !run.elsewhere);
}

/** Runs for the workspace on screen. */
export function runsFor(
  runs: BackgroundRun[],
  workspace: string,
  projectId: string | null,
  workspaceInstanceId: string,
): BackgroundRun[] {
  return runs.filter((run) => runMatchesWorkspace(run, workspace, projectId, workspaceInstanceId));
}

function patch(id: string, next: Partial<BackgroundRun>, persist = true) {
  useBackgroundRuns.setState((state) => ({
    runs: state.runs.map((run) => (run.id === id ? timed({ ...run, ...next }) : run)),
  }));
  if (persist) save();
}

/** Its figures say how long it has taken, or took. */
function timed(run: BackgroundRun): BackgroundRun {
  if (!run.figures) return run;
  const ms = (run.finishedAt ?? Date.now()) - run.createdAt;
  return { ...run, figures: { ...run.figures, ms } };
}

function get(id: string): BackgroundRun | undefined {
  return useBackgroundRuns.getState().runs.find((run) => run.id === id);
}

type TurnResult = {
  text: string;
  edits: ProposedEdit[];
  verify?: VerifyReport;
  rules?: string[];
  skills?: string[];
  memoryReceipt?: MemoryContextReceipt;
};

/** One agent turn on the run's snapshot. Null when it failed; the run then says why. */
async function turn(
  id: string,
  snapshot: Record<string, string>,
  instruction: string,
  source: ModelSource,
  staged: ProposedEdit[],
  signal: AbortSignal,
  skillsInRun: string[] = [],
): Promise<TurnResult | null> {
  const owner = get(id);
  const ws = useWorkspace.getState();
  if (!owner) return null;
  if (!canContinueBackgroundTurn(owner, ws.name, ws.projectId, ws.workspaceInstanceId)) {
    patch(id, {
      state: "stopped",
      status: "Stopped because the project changed.",
      finishedAt: Date.now(),
    });
    return null;
  }
  const input = agentPayload(instruction, "composer", source, null, {
    phase: "skip",
    pendingEdits: staged,
    files: snapshot,
    fresh: true,
    unattended: true,
    // The first turn is the person's own request; a fix after it is written by the editor.
    ...(staged.length === 0 ? { typed: instruction } : {}),
    // The fix is held to the skills the first turn followed; the board's own chat is not this run's.
    skillsInRun,
  });
  const opened = await openAgentStream(input, source, signal);
  if (!opened.ok) {
    patch(id, {
      state: "failed",
      status: opened.error,
      error: opened.error,
      finishedAt: Date.now(),
    });
    return null;
  }
  let result: TurnResult | null = null;
  let error: string | null = null;
  let text = "";
  const before = owner.figures?.models ?? [];
  /** On the real text: what is hidden from the agent is hidden from it alone. */
  const real = (edits: ProposedEdit[]) =>
    restoreRedacted(edits, snapshot, input.pendingEdits).filter(
      (edit) => !takesBack(edit, snapshot),
    );
  await opened.run((event) => {
    const run = get(id);
    if (!run) return;
    if (event.type === "status") patch(id, { status: event.text }, false);
    else if (event.type === "text") {
      text += event.delta;
      patch(id, { text }, false);
    } else if (event.type === "note") {
      // The final text has it too. A run stopped before that keeps it here.
      text += `${text && "\n\n"}${event.text}\n\n`;
      patch(id, { text });
    } else if (event.type === "trace") {
      const path = typeof event.trace.args?.path === "string" ? ` · ${event.trace.args.path}` : "";
      patch(id, { steps: run.steps + 1, status: `${event.trace.name}${path}` }, false);
    } else if (event.type === "edits") patch(id, { edits: real(event.edits) }, false);
    else if (event.type === "figures")
      patch(id, { figures: { models: addUp([...before, ...event.models]) } });
    else if (event.type === "done")
      result = {
        text: event.text,
        edits: real(event.edits),
        verify: event.verify,
        rules: event.rules,
        skills: event.skills,
        memoryReceipt: receiptForProject(event.memoryReceipt, input.projectId),
      };
    else if (event.type === "error") error = event.error || "The agent stopped.";
  });
  if (signal.aborted) return null;
  if (!result) {
    const why = error ?? "The agent stopped without an answer.";
    patch(id, { state: "failed", status: why, error: why, finishedAt: Date.now() });
    return null;
  }
  return result;
}

/** The project's tests on the change, as the check strip runs them: a failure the snapshot shares is not the change's. */
async function testsOn(
  snapshot: Record<string, string>,
  merged: Record<string, string>,
  edits: ProposedEdit[],
  verify: VerifyReport | undefined,
  signal: AbortSignal,
): Promise<BrowserTests> {
  if (verify?.status === "passed" || verify?.status === "failed") return null;
  if (!edits.some((edit) => isScriptPath(edit.path) || /\.json$/i.test(edit.path))) return null;
  const plan = planBrowserRun(merged);
  if (!plan.ok) return { state: "unsupported", reason: plan.reason };
  const { runTestsInBrowser } = await import("@/lib/runner/browser");
  const staged = await runTestsInBrowser(merged, { signal });
  if (staged.kind === "unsupported") return { state: "unsupported", reason: staged.reason };
  let preexisting = false;
  if (!staged.passed && !staged.timedOut) {
    const before = await runTestsInBrowser(snapshot, { signal });
    preexisting = before.kind === "done" && compareRuns(staged, before).preexisting;
  }
  return {
    state: "done",
    script: "test",
    passed: staged.passed,
    detail: staged.detail,
    pass: staged.pass,
    preexisting,
    ...(staged.evidence ? { evidence: staged.evidence } : {}),
  };
}

/** The check strip's checks, run without the strip. The page render needs the editor, so it waits until the run is opened. */
export async function checkInBackground(
  snapshot: Record<string, string>,
  edits: ProposedEdit[],
  verify: VerifyReport | undefined,
  signal: AbortSignal,
): Promise<CheckRow[]> {
  const merged = mergeEdits(snapshot, edits);
  const tsPaths = [
    ...new Set(edits.filter((e) => isTsPath(e.path) && e.newText !== "").map((e) => e.path)),
  ];
  let tsc: TscCheck = null;
  // Even when Lezer says a file does not parse: TypeScript's parser settles that (see changeChecks).
  if (tsPaths.length > 0) {
    const { pathsToCheck, typecheckChange } = await import("@/lib/workspace/tsc");
    tsc = await typecheckChange(merged, snapshot, pathsToCheck(merged, tsPaths), signal);
  }
  const browser = await testsOn(snapshot, merged, edits, verify, signal);
  const hooks = hooksFor(parseHooks(snapshot[HOOKS_PATH]).hooks, "stage", [
    ...new Set(edits.map((e) => e.path)),
  ]);
  const hookRuns =
    hooks.length > 0 ? await runHooks(hooks, merged, { before: snapshot, signal }) : [];
  const rows = changeChecks({
    files: snapshot,
    edits,
    render: null,
    verify: verify ?? null,
    browser,
    tsc,
    hooks: hookRuns.map((run) => hookRunCommand(run, merged)),
    projectMs: OWN_CHECKS_MS,
  });
  const page = renderEntry(snapshot, edits, { runScripts: useIdeUi.getState().runPreviewScripts });
  return rows.map((row) =>
    row.id === "preview" && page
      ? { ...row, status: "skip" as const, detail: "Rendered when you open this run." }
      : row,
  );
}

async function drive(
  id: string,
  snapshot: Record<string, string>,
  instruction: string,
  source: ModelSource,
) {
  const controller = new AbortController();
  controllers.set(id, controller);
  const signal = controller.signal;
  try {
    const owner = get(id);
    if (!owner) return;
    const first = await turn(id, snapshot, instruction, source, [], signal);
    if (!first) return;
    let edits = pendingEdits(first);
    let text = first.text;
    let verify = first.verify;
    const receipts: BackgroundMemoryReceipt[] = [];
    const initialReceipt = receiptForProject(first.memoryReceipt, owner.projectId);
    if (initialReceipt) receipts.push({ turn: "initial", receipt: initialReceipt });
    const rules = new Set(first.rules ?? []);
    if (rules.size > 0) patch(id, { rules: [...rules] }, false);
    if (edits.length === 0) {
      patch(id, {
        state: "ready",
        text,
        edits: [],
        ...(receipts.length ? { memoryReceipts: receipts } : {}),
        status: "Finished with no changes.",
        finishedAt: Date.now(),
      });
      return;
    }
    patch(id, { state: "checking", text, edits, status: "Checking the change…" });
    let rows = await checkInBackground(snapshot, edits, verify, signal);
    if (signal.aborted) return;
    let fixed = false;
    // The same one look the foreground gets. A replay cannot write a new fix.
    const ws = useWorkspace.getState();
    const sameProject = canContinueBackgroundTurn(
      owner,
      ws.name,
      ws.projectId,
      ws.workspaceInstanceId,
    );
    const needsFix = lookFailures(rows).length > 0 && !useIdeUi.getState().aiReplay;
    if (needsFix && sameProject) {
      fixed = true;
      const attempt = {
        edits: edits.map((edit) => ({
          path: edit.path,
          oldText: edit.oldText,
          newText: edit.newText,
        })),
        rows: rows
          .filter((row) => row.status === "fail")
          .map((row) => ({ id: row.id, label: row.label, detail: row.detail })),
      };
      patch(id, {
        state: "fixing",
        checks: rows,
        fixed,
        attempt,
        status: `${lookFailures(rows)[0]} Fixing it…`,
      });
      const second = await turn(
        id,
        snapshot,
        fixInstruction(instruction, lookPrompt(rows)),
        source,
        edits,
        signal,
        first.skills ?? [],
      );
      if (!second) return;
      const fixReceipt = receiptForProject(second.memoryReceipt, owner.projectId);
      if (fixReceipt) receipts.push({ turn: "fix", receipt: fixReceipt });
      const next = pendingEdits(second);
      if (next.length > 0) edits = next;
      text = second.text.trim() ? `${text}\n\n${second.text}` : text;
      verify = second.verify ?? verify;
      for (const path of second.rules ?? []) rules.add(path);
      patch(id, { state: "checking", text, edits, status: "Checking the fix…" });
      rows = await checkInBackground(snapshot, edits, verify, signal);
      if (signal.aborted) return;
    }
    const done = { edits, checks: rows, fixed, ...(rules.size > 0 ? { rules: [...rules] } : {}) };
    patch(id, {
      state: "ready",
      text,
      ...done,
      ...(receipts.length ? { memoryReceipts: receipts } : {}),
      status:
        needsFix && !sameProject
          ? readyLine(done) + " Automatic fix skipped because the project changed."
          : readyLine(done),
      finishedAt: Date.now(),
    });
  } catch (error) {
    if (signal.aborted) return;
    const why = error instanceof Error ? error.message : "The run failed.";
    patch(id, { state: "failed", status: why, error: why, finishedAt: Date.now() });
  } finally {
    controllers.delete(id);
  }
}

/**
 * Starts a run on the files as they are now. Returns why it could not start,
 * or null.
 */
export function startBackgroundRun(instruction: string, source: ModelSource): string | null {
  const text = instruction.trim();
  if (!text) return "Say what the run should do.";
  hydrateBackgroundRuns();
  const ws = useWorkspace.getState();
  const blocked = startBlocked(working(ws));
  if (blocked) return blocked;
  launch([newRun(text, ws.name, ws.projectId, ws.workspaceInstanceId, source)], ws.files);
  return null;
}

/**
 * Best of 3: the same task as three background runs on the same files, each
 * checked like any other. The board ranks them by what the checks earned
 * (best-of.ts). Needs three free slots, so all three start together.
 */
export function startBestOf(instruction: string, source: ModelSource): string | null {
  const text = instruction.trim();
  if (!text) return "Say what the runs should do.";
  hydrateBackgroundRuns();
  const ws = useWorkspace.getState();
  const blocked = bestOfBlocked(liveCount(working(ws)), MAX_BACKGROUND_RUNS);
  if (blocked) return blocked;
  const group = `best_${crypto.randomUUID()}`;
  launch(
    Array.from({ length: BEST_OF }, (_, index) => ({
      ...newRun(text, ws.name, ws.projectId, ws.workspaceInstanceId, source),
      group: { id: group, index, of: BEST_OF },
    })),
    ws.files,
  );
  return null;
}

function newRun(
  instruction: string,
  workspace: string,
  projectId: string | null,
  workspaceInstanceId: string,
  source: ModelSource,
): BackgroundRun {
  const tab = thisTab();
  return {
    id: `bg_${crypto.randomUUID()}`,
    ...(tab ? { tab } : {}),
    instruction,
    workspace,
    projectId,
    ...(projectId === null ? { workspaceInstanceId } : {}),
    source,
    createdAt: Date.now(),
    state: "working",
    status: "Starting…",
    text: "",
    edits: [],
    checks: null,
    fixed: false,
    steps: 0,
  };
}

/** Every run starts from the same snapshot of the files: the ones as they are now. */
function launch(runs: BackgroundRun[], files: Record<string, string>) {
  // Persist local identity with the run, even before the first server save.
  if (runs.some((run) => run.projectId === null)) flushWorkspacePersist();
  for (const run of runs) {
    started.add(run.id);
    own.add(run.id);
  }
  useBackgroundRuns.setState((state) => ({ runs: [...runs, ...state.runs] }));
  save();
  void import("@/lib/workspace/tsc").then((tsc) => tsc.warmTypecheck(files)).catch(() => undefined);
  for (const run of runs) void drive(run.id, files, run.instruction, run.source);
}

/** A Best of 3, every attempt: stopped and taken off the board. */
export function discardGroup(groupId: string) {
  const ids = useBackgroundRuns
    .getState()
    .runs.filter((run) => run.group?.id === groupId)
    .map((run) => run.id);
  for (const id of ids) discardBackgroundRun(id);
}

/** The same Best of 3 again, on the files as they are now. */
export function rerunGroup(groupId: string): string | null {
  const first = useBackgroundRuns.getState().runs.find((run) => run.group?.id === groupId);
  if (!first) return null;
  const ids = useBackgroundRuns
    .getState()
    .runs.filter((run) => run.group?.id === groupId)
    .map((run) => run.id);
  for (const id of ids) stopBackgroundRun(id);
  const blocked = startBestOf(first.instruction, first.source);
  if (!blocked) drop(ids);
  return blocked;
}

export function stopBackgroundRun(id: string) {
  controllers.get(id)?.abort();
  controllers.delete(id);
  const run = get(id);
  if (run && isLive(run) && own.has(id))
    patch(id, { state: "stopped", status: "Stopped.", finishedAt: Date.now() });
}

export function discardBackgroundRun(id: string) {
  stopBackgroundRun(id);
  drop([id]);
}

/** The same task again, on the files as they are now. */
export function rerunBackgroundRun(id: string): string | null {
  const run = get(id);
  if (!run) return null;
  const blocked = startBackgroundRun(run.instruction, run.source);
  if (!blocked) discardBackgroundRun(id);
  return blocked;
}

export type OpenOutcome =
  { ok: true; merged: string[]; ownCopy: boolean } | { ok: false; error: string };

/**
 * Brings a finished run into Composer as a run of its own: its reply, and its
 * change staged on the files as they are now, with the change that waits or on
 * its own copy (`place`). Lines the person changed since are theirs or the
 * run's to keep, as for any change that waits. The attempts of a Best of 3 are
 * copies to choose from.
 */
export function openBackgroundRun(id: string): OpenOutcome {
  const run = get(id);
  if (!run) return { ok: false, error: "That run is gone." };
  if (useWorkspace.getState().agentRunning) return { ok: false, error: WAIT_FOR_TURN };
  const ws = useWorkspace.getState();
  if (run.state !== "ready") return { ok: false, error: "This run is not ready to open." };
  if (!runMatchesWorkspace(run, ws.name, ws.projectId, ws.workspaceInstanceId))
    return { ok: false, error: "Open this run's project first." };
  const memoryReceipts = backgroundReceiptsForProject(run.memoryReceipts, run.projectId);
  const { edits: made, merged } = editsToOpen(run, ws.files);
  const { group } = run;
  const { edits, on, ownCopy } = place(
    made.map((edit, i) => ({ ...edit, id: `${run.id}_${i}_${edit.path}` })),
    group ? `Attempt ${group.index + 1} · ${run.instruction}` : run.instruction,
    group?.id,
  );
  const stamp = Date.now();
  const runId = `u_${run.id}`;
  const note = merged.length > 0 ? `\n\nCarried onto your newer ${merged.join(", ")}.` : "";
  ws.addMessage({
    id: runId,
    role: "user",
    content: run.instruction,
    createdAt: stamp,
    runId,
    ...on,
  });
  ws.addMessage({
    id: `a_${run.id}`,
    role: "assistant",
    content: `${run.text.trim() || "Done."}${note}`,
    edits,
    agentLabel: "Background",
    createdAt: stamp + 1,
    runId,
    modelSource: run.source,
    ...(memoryReceipts ? { backgroundMemoryReceipts: memoryReceipts } : {}),
    ...(run.figures ? { figures: run.figures } : {}),
    ...(run.rules?.length ? { rules: run.rules } : {}),
    // Its one automatic fix was spent in the background.
    ...(run.fixed ? { autoFixed: true } : {}),
    ...on,
  });
  if (on.copyId) ws.setActiveCopy(on.copyId);
  if (run.attempt && (run.checks ?? []).some((row) => row.status === "fail")) {
    useIdeUi.getState().setFailedAttempt(run.attempt);
  }
  const first = edits[0];
  if (first) ws.openFile(first.path);
  drop([id]);
  return { ok: true, merged, ownCopy };
}
