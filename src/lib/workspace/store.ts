import { create } from "zustand";
import { LocalUserData } from "@/lib/auth/local-user-data";
import { stampFiles, type GithubOrigin, type GithubSource } from "@/lib/github/roundtrip";
import { symbolIndex } from "@/lib/indexer/search";
import { isSecretPath, safeRelPath } from "@/lib/security/redact";
import { DEMO_FILES, DEMO_WORKSPACE_NAME } from "./demo-repo";
import { checkpointLabel, pushCheckpoint, snapshotPaths } from "./checkpoint";
import { commitMessage, editsAfterRevert, revertConflicts, stampsAfter } from "./commits";
import {
  LESSONS_PATH,
  lessonAfterKeep,
  lessonsForPrompt,
  rememberRefusal,
  keptLine,
  refusalLine,
  removeLesson,
  upsertLesson,
} from "./lessons";
import { useIdeUi } from "@/lib/ui-store";
import { plural } from "@/lib/plural";
import { markProjectStarted } from "./project";
import {
  savedStep,
  trimHistory,
  validCheckpoints,
  validLeft,
  validMessages,
  validWorkspaceFiles,
} from "./persist";
import {
  sameWrite,
  stagedAgain,
  takeBack,
  wayInWords,
  withoutWrites,
  withWrite,
} from "./take-back";
import { toast } from "sonner";
import { askedFor, clearedChat, savedChat } from "./board";
import {
  activeCopyOf,
  copiesToKeep,
  copyNames,
  keepSet,
  labelOf,
  newLabel,
  openCopyIds,
  type RunCopy,
} from "./copies";
import { dropHunk, hunksFromDiff } from "@/lib/agent/apply-edit";
import { notesLeft } from "@/lib/agent/unredact";
import { hunkAnchorLines, hunkIndexAt } from "@/lib/editor/review-nav";
import { moveFileKey } from "@/lib/editor/session";
import {
  isPreviewNote,
  mergeEdits as overlayEdits,
  needsTheRest,
  previewNotesForEdit,
} from "./preview-check";
import { fileListOf, keepFileList, withFiles, writeWorkspaceFile } from "./file-list";
import { canApply, mayApply } from "./checks";
import { appliedLine } from "./verdict";
import { checksMatch } from "./verify-id";
import { editsUnderCheck, settledBy, waitAgain } from "./edits";
import {
  projectAdoption,
  readSentSaves,
  withoutSecrets,
  workspaceHash,
  type SentSave,
  type SyncState,
} from "./sync";
import { holdsMore, KnownSaves, sameProject, takeIn, type SharedProject } from "./other-tabs";
import {
  allKept,
  forget,
  keepEarlier,
  keepForTab,
  keepNewest,
  keepNewestEarlier,
  keptForThisTab,
  keptOf,
  nameOf,
  tabLeft,
  tabShows,
  tabWrote,
} from "./tab-projects";
import { applyStackMemory } from "@/lib/agent/stack";
import { findRules } from "./rules";
import type {
  AgentMode,
  ChatMessage,
  Checkpoint,
  ProjectSymbol,
  LocalCommit,
  ProposedEdit,
} from "./types";

const STORAGE_KEY = "aperture-workspace-v2";

type Selection = {
  path: string;
  text: string;
  fromLine: number;
  toLine: number;
  empty: boolean;
} | null;

type WorkspaceState = {
  /** Goes up when another project, or the saved copy of this one, is opened over the files. */
  opened: number;
  name: string;
  files: Record<string, string>;
  fileList: string[];
  openTabs: string[];
  recentPaths: string[];
  activePath: string | null;
  previewPath: string | null;
  pinned: string[];
  dirtyPaths: string[];
  /** Every name the project declares, for autocomplete. */
  symbols: ProjectSymbol[];
  indexing: boolean;
  messages: ChatMessage[];
  checkpoints: Checkpoint[];
  commits: LocalCommit[];
  /** Composer runs that each have their own pending edits. */
  copies: RunCopy[];
  /** The copy the review strip is showing. Null when there is nothing to choose. */
  activeCopyId: string | null;
  agentRunning: boolean;
  runningMode: AgentMode | null;
  /** Saved-copy revision this workspace is in step with; null if never synced. */
  revision: number | null;
  /** Browser-local identity of this opened workspace, unchanged by its first save. */
  workspaceInstanceId: string;
  /** Stable server-side project ID for this workspace, when it has been synced. */
  projectId: string | null;
  /** Content hash at that moment, so unsaved edits are detectable after a reload. */
  syncedHash: string | null;
  /** The last saves that went out, to recognise one after a reload that lost its answer. */
  sentSaves: SentSave[];
  syncState: SyncState;
  /** Set when this project was opened from GitHub, so changes can go back. */
  github: GithubOrigin | null;
  selection: Selection;
  /** Skipped diffs and hand-edits. The next run has to read these before it suggests again. */
  refusals: string[];
  /** Changes the person applied. The next run prefers this shape of edit. */
  kept: string[];
  hydrate: () => void;
  loadDemo: () => void;
  loadProject: (name: string, files: Record<string, string>, source?: GithubSource | null) => void;
  reindex: () => void;
  openFile: (path: string) => void;
  openPreview: (path: string) => void;
  closeTab: (path: string) => void;
  setActive: (path: string) => void;
  pinTab: (path: string) => void;
  writeFile: (path: string, content: string) => void;
  createFile: (path: string, content?: string) => void;
  deleteFile: (path: string) => void;
  /** Moves a file to `to`, its tabs and place in the recent list with it. False when `to` is taken or not a workspace path. */
  moveFile: (from: string, to: string) => boolean;
  setSelection: (selection: Selection) => void;
  addMessage: (message: ChatMessage) => void;
  patchMessage: (id: string, patch: Partial<ChatMessage>) => void;
  setAgentRunning: (running: boolean, mode?: AgentMode | null) => void;
  /** Applies one of the edits under check, as it fits the file now. */
  applyEdit: (edit: Pick<ProposedEdit, "id">) => void;
  rejectEdit: (editId: string) => void;
  /** `anyway`: the person chose to keep a red change (Apply anyway); a running check still blocks. */
  /** False when it is refused: the checks, a note or a choice hold it, or nothing waits. */
  applyAllPending: (opts?: { anyway?: boolean }) => boolean;
  rejectAllPending: () => void;
  dropHunkAt: (editId: string, line: number) => void;
  /** Lines both the person and a waiting edit changed: `mine` keeps the file's, `change` takes the edit's. */
  settleClash: (editId: string, keep: "mine" | "change") => void;
  clearPendingNotes: (editId?: string) => void;
  dismissNote: (editId: string, noteId: string) => void;
  /**
   * Takes a change back and keeps what is newer. Where that is in the way, only with `agreed`: the
   * words the person was shown about it. Null when there is no such checkpoint, or not any more.
   */
  undoCheckpoint: (id: string, agreed?: string) => Undone | null;
  /**
   * Runs `write`, a direct change to these files, and keeps it for Undo as one step: a new one, or
   * one more write of the step `into`. Gives the step's id.
   */
  changeFiles: (
    paths: string[],
    label: string,
    write: () => void,
    opts?: { moved?: Checkpoint["moved"]; into?: string },
  ) => string;
  revertCommit: (
    id: string,
  ) => { ok: true; commit: LocalCommit; newer: string[] } | { ok: false; error: string };
  forkCopy: (label: string, task?: string) => string;
  setActiveCopy: (id: string | null) => void;
  /** All but the runs whose change still waits, and the one at work. */
  clearChat: () => void;
  recordLesson: (messageId: string, score: "up" | "down", note: string) => void;
  clearLesson: (messageId: string) => void;
  markSynced: (revision: number, hash: string) => void;
  /** Saved (Ctrl/⌘+S): these files' dots go. Their text was kept all along; a save runs their save hooks. */
  markSaved: (paths: string[]) => void;
  adoptRemote: (
    name: string,
    files: Record<string, string>,
    revision: number,
    projectId: string,
  ) => void;
  setSyncState: (state: SyncState) => void;
  setProjectId: (projectId: string | null) => void;
  setGithub: (github: GithubOrigin | null) => void;
  syncStackMemory: () => void;
};

/** What came of an Undo. Not ok: something newer is in the way, and nothing was undone. */
export type Undone =
  { ok: true; label: string; newer: string[] } | { ok: false; label: string; inTheWay: string };

type PersistShape = {
  name: string;
  files: Record<string, string>;
  openTabs: string[];
  recentPaths?: string[];
  activePath: string | null;
  previewPath?: string | null;
  pinned?: string[];
  dirtyPaths?: string[];
  messages: ChatMessage[];
  checkpoints?: Checkpoint[];
  commits?: LocalCommit[];
  copies?: RunCopy[];
  activeCopyId?: string | null;
  revision?: number | null;
  projectId?: string | null;
  workspaceInstanceId?: string;
  syncedHash?: string | null;
  sentSaves?: SentSave[];
  github?: GithubOrigin | null;
  refusals?: string[];
  kept?: string[];
};

function validRefusals(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.reduce<string[]>(
    (lines, row) => (typeof row === "string" ? rememberRefusal(lines, row) : lines),
    [],
  );
}

const saves = new KnownSaves();

function persist() {
  if (typeof window === "undefined" || reopening) return;
  // Somebody signed out, or back in, since this page read the project: it is not theirs to keep now.
  if (LocalUserData.pageState(LocalUserData.browser()) !== "current") return;
  // Another tab wrote since: what it did there stays.
  const { write: hasWork, over } = takeInOtherTab();
  if (!hasWork) return;
  const state = useWorkspace.getState();
  const stores = LocalUserData.browser();
  // That tab has another project open, and gets it back when it is loaded again.
  if (over) keepForTab(stores, over.project, over.text, Date.now(), state);
  const { full, base } = toSave(state);
  const write = (shape: object) => {
    const text = saves.write(shape);
    try {
      localStorage.setItem(STORAGE_KEY, text);
    } catch {
      return false;
    }
    saves.add(text);
    tabWrote(stores, state);
    return true;
  };
  if (write(full)) return;
  // Out of room. First to go are the projects this tab had before, oldest first.
  for (const earlier of [2, 1, 0]) {
    if (keepNewestEarlier(stores, earlier) === 0) continue;
    sayEarlierWent();
    if (write(full)) return;
  }
  // Then those of tabs long closed, then this one's own steps, and the project of the last other
  // tab only when this one does not fit beside it.
  for (const others of [1, 0]) {
    keepNewest(stores, others);
    if (write(full) || write(base)) return;
  }
  warnStorageFull(state.syncState === "local");
}

/** The project as the browser keeps it, and the least of it for a browser that is out of room. */
function toSave(state: WorkspaceState) {
  const base: PersistShape = {
    name: state.name,
    files: state.files,
    openTabs: state.openTabs,
    recentPaths: state.recentPaths,
    activePath: state.activePath,
    previewPath: state.previewPath,
    pinned: state.pinned,
    dirtyPaths: state.dirtyPaths,
    // Finished edits keep their counts, not two copies of the file: those grew the save past the quota.
    messages: trimHistory(savedChat(state.messages), state.commits),
    revision: state.revision,
    projectId: state.projectId,
    workspaceInstanceId: state.workspaceInstanceId,
    syncedHash: state.syncedHash,
    sentSaves: state.sentSaves,
    github: state.github,
  };
  const full: PersistShape = {
    ...base,
    checkpoints: state.checkpoints.map((step) => savedStep(step, state.files) as Checkpoint),
    commits: state.commits.slice(-20).map((step) => savedStep(step, state.files) as LocalCommit),
    copies: copiesToKeep(state.copies, state.messages),
    activeCopyId: state.activeCopyId,
    refusals: state.refusals.slice(-8),
    kept: state.kept.slice(-8),
  };
  return { full, base };
}

/**
 * The part of a saved project that every tab with it open shares. Null when it is no project.
 * A tab that ran out of room left its steps out: that is not removing them, so they are as `before`.
 */
function sharedIn(text: string | null, before?: SharedProject | null): SharedProject | null {
  try {
    const parsed = JSON.parse(text ?? "null") as PersistShape | null;
    const stored = parsed && validWorkspaceFiles(parsed.files, parsed.projectId);
    if (!stored) return null;
    const shared = sharedPart(parsed, stored);
    if (parsed.checkpoints || !before) return shared;
    const { checkpoints, commits, copies, refusals, kept } = before;
    return { ...shared, checkpoints, commits, copies, refusals, kept };
  } catch {
    return null;
  }
}

function sharedPart(parsed: PersistShape, stored: Record<string, string>): SharedProject {
  const name =
    typeof parsed.name === "string" && parsed.name.trim() ? parsed.name : DEMO_WORKSPACE_NAME;
  const files = seedFiles(stored, name);
  return {
    workspaceInstanceId:
      typeof parsed.workspaceInstanceId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
        parsed.workspaceInstanceId,
      )
        ? parsed.workspaceInstanceId
        : crypto.randomUUID(),
    revision: typeof parsed.revision === "number" ? parsed.revision : null,
    projectId:
      typeof parsed.projectId === "string" && /^prj_[a-zA-Z0-9_-]{1,64}$/.test(parsed.projectId)
        ? parsed.projectId
        : null,
    syncedHash: typeof parsed.syncedHash === "string" ? parsed.syncedHash : null,
    sentSaves: readSentSaves(parsed.sentSaves),
    name,
    files,
    dirtyPaths: (Array.isArray(parsed.dirtyPaths) ? parsed.dirtyPaths : []).filter(
      (p) => typeof p === "string" && files[p] !== undefined,
    ),
    messages: validMessages(parsed.messages),
    checkpoints: validCheckpoints(parsed.checkpoints, stored),
    commits: validCommits(parsed.commits, stored),
    copies: validCopies(parsed.copies),
    github: validGithub(parsed.github) ? parsed.github : null,
    refusals: validRefusals(parsed.refusals),
    kept: validRefusals(parsed.kept),
  };
}

/** The files as another tab left them, until this one changes something. */
let filesFromOtherTab: Record<string, string> | null = null;

/** Whether what there is to save was done in another tab, which saves it itself while it is open. */
export function doneInOtherTab(): boolean {
  return useWorkspace.getState().files === filesFromOtherTab;
}

/** `write`: this tab may save. `over`: another tab's project, which that would be in place of. */
type TakenIn = { write: boolean; over?: { project: SharedProject; text: string } };

/**
 * Takes in what another tab saved since this one last looked: files, chat, steps and what waits.
 * Not to `write` when that is another project, and this tab has nothing to put in its place.
 */
function takeInOtherTab(): TakenIn {
  const stores = LocalUserData.browser();
  // Where each tab signs in for itself, the other one may be somebody else's.
  if (stores.perTab || LocalUserData.pageState(stores) !== "current") return { write: true };
  let text: string | null;
  try {
    text = localStorage.getItem(STORAGE_KEY);
  } catch {
    return { write: true };
  }
  if (text === null || text === saves.last) return { write: true };
  const state = useWorkspace.getState();
  // As it would be read back, so that only what was done here counts as different.
  const mine = sharedIn(JSON.stringify(toSave(state).full));
  const before = sharedIn(saves.last);
  let theirs = sharedIn(text, before);
  if (!theirs || !mine) return { write: true };
  let over: TakenIn["over"];
  if (!sameProject(mine, theirs)) {
    over = { project: theirs, text };
    // A third tab can have saved this project before that one was written over it.
    const own = keptOf(stores, mine);
    const kept = own === saves.last ? null : sharedIn(own, before);
    if (own === null || !kept) return { write: !before || holdsMore(before, mine), over };
    [text, theirs] = [own, kept];
  }
  const newest = saves.sharedWith(text);
  const both = newest === saves.last ? before : sharedIn(newest, before);
  const base = both && sameProject(both, mine) ? both : mine;
  const { project, clashes, ahead } = takeIn(base, mine, theirs);
  saves.add(text);
  const files = sameText(state.files, project.files) ? state.files : project.files;
  const { openTabs, activePath } = syncTabs(files, state.openTabs, state.activePath);
  const has = (path: string) => files[path] !== undefined;
  const hash = () => workspaceHash(project.name, withoutSecrets(files));
  if (files !== state.files) filesFromOtherTab = sameText(files, theirs.files) ? files : null;
  useWorkspace.setState({
    ...project,
    ...withFiles(files, state.fileList),
    openTabs,
    activePath,
    recentPaths: state.recentPaths.filter(has),
    pinned: state.pinned.filter(has),
    previewPath: state.previewPath && has(state.previewPath) ? state.previewPath : null,
    // What did not change stays the very same here, with all it still knows.
    messages: withOwn(state.messages, mine.messages, project.messages),
    checkpoints: withOwn(state.checkpoints, mine.checkpoints, project.checkpoints),
    commits: withOwn(state.commits, mine.commits, project.commits),
    copies: withOwn(state.copies, mine.copies, project.copies),
    ...(project.syncedHash !== null &&
    state.syncState !== "conflict" &&
    project.syncedHash === hash()
      ? { syncState: "saved" as const }
      : {}),
  });
  if (files !== state.files) scheduleReindex();
  if (ahead) schedulePersist();
  if (clashes.length > 0)
    toast.warning(`${clashes.join(", ")} changed in two tabs at once.`, {
      description: "The same lines were changed in both. This tab's text is kept.",
      duration: 12_000,
    });
  return { write: !over || ahead, over };
}

function sameText(a: Record<string, string>, b: Record<string, string>): boolean {
  const paths = Object.keys(a);
  return paths.length === Object.keys(b).length && paths.every((path) => a[path] === b[path]);
}

/** `merged`, where a row that is as it was saved from here is the one in memory, after those too old to be saved. */
function withOwn<T extends { id: string }>(memory: T[], saved: T[], merged: T[]): T[] {
  const byId = (rows: T[]) => new Map(rows.map((row) => [row.id, row]));
  const [own, was] = [byId(memory), byId(saved)];
  const rows = merged.map((row) =>
    JSON.stringify(was.get(row.id)) === JSON.stringify(row) ? (own.get(row.id) ?? row) : row,
  );
  const first = memory.findIndex((row) => was.has(row.id));
  const old = memory
    .slice(0, Math.max(0, first))
    .filter((row) => !merged.some((other) => other.id === row.id));
  const next = [...old, ...rows];
  return next.length === memory.length && next.every((row, i) => row === memory[i]) ? memory : next;
}

/** Before a step that counts once: what another tab did a moment ago is known here first. */
export function knowOtherTab() {
  if (typeof window !== "undefined") takeInOtherTab();
}

let listening = false;
let lookTimer: ReturnType<typeof setTimeout> | null = null;

/** From now on this tab shows what is done to the project in the others. */
function followOtherTabs() {
  if (listening) return;
  listening = true;
  window.addEventListener?.("storage", (event) => {
    if (event.key !== STORAGE_KEY || event.newValue === null || lookTimer) return;
    lookTimer = setTimeout(() => {
      lookTimer = null;
      takeInOtherTab();
    }, 60);
  });
}

/** Another project is opened from here on: what this tab still holds is saved already. */
let reopening = false;

/** The demo as it came, which can always be opened again. */
function isPlainDemo(project: SharedProject): boolean {
  return (
    project.name === DEMO_WORKSPACE_NAME &&
    project.messages.length === 0 &&
    project.commits.length === 0 &&
    workspaceHash(project.name, project.files) === DEMO_SYNC_HASH
  );
}

/** Whether something of the project is nowhere but in this browser. */
function onlyHere(project: SharedProject): boolean {
  if (isPlainDemo(project)) return false;
  const saved = project.projectId !== null && project.syncedHash !== null;
  return (
    !saved || workspaceHash(project.name, withoutSecrets(project.files)) !== project.syncedHash
  );
}

/**
 * Keeps the open project among the earlier ones, before another one takes its place. Without its
 * secret files, as in an account. False when there is nothing to keep, or no room for it.
 */
export function keepOpenProject(): boolean {
  if (typeof window === "undefined") return false;
  const stores = LocalUserData.browser();
  // Where each tab signs in for itself, the next one to look may be somebody else.
  if (stores.perTab || LocalUserData.pageState(stores) !== "current") return false;
  const state = useWorkspace.getState();
  const { full, base } = toSave(state);
  const mine = sharedIn(JSON.stringify(full));
  if (!mine || !onlyHere(mine)) return false;
  return [full, base].some((shape) => {
    const text = LocalUserData.workspaceWithoutSecrets(saves.write(shape));
    return text !== null && keepEarlier(stores, state, text);
  });
}

/** Before another project is opened in this tab. */
function leaveOpenProject() {
  if (keepOpenProject()) tabLeft(LocalUserData.browser());
}

/** After its account deleted a project: the copies beside the open one go too. */
export function forgetProject(projectId: string) {
  if (typeof window !== "undefined") forget(LocalUserData.browser(), projectId);
}

export type EarlierProject = { id: string; name: string; at: number | null };

/**
 * The projects that are only in this browser, besides the one in this tab: those another one was
 * opened in place of, and those of other tabs, open or closed. Newest first.
 */
export function earlierProjects(): EarlierProject[] {
  if (typeof window === "undefined") return [];
  const stores = LocalUserData.browser();
  if (stores.perTab || LocalUserData.pageState(stores) !== "current") return [];
  const state = useWorkspace.getState();
  const rows: EarlierProject[] = [];
  const add = (text: string | null, at: number | null) => {
    const project = sharedIn(text);
    if (!project || sameProject(project, state) || !onlyHere(project)) return;
    const id = nameOf(project);
    const { github } = project;
    const name = github ? `${github.owner}/${github.repo}` : project.name;
    if (rows.some((row) => row.id === id)) return;
    if (at === null) rows.unshift({ id, name, at });
    else rows.push({ id, name, at });
  };
  for (const kept of allKept(stores)) add(kept.text, kept.at);
  try {
    // Another tab's, the last one worked on. It has no time of its own.
    add(localStorage.getItem(STORAGE_KEY), null);
  } catch {
    // Storage blocked: nothing is kept either.
  }
  return rows;
}

/**
 * Makes this tab show one of them at its next load. The project it shows now stays in the browser,
 * whole, as that of another tab does. False, and nothing changes, when it cannot be kept.
 */
export function reopenProject(id: string): boolean {
  if (typeof window === "undefined") return false;
  const stores = LocalUserData.browser();
  const isThere = (name: string) =>
    allKept(stores).some((one) => one.name === name) || inBrowser() === name;
  const inBrowser = () => {
    const open = sharedIn(localStorage.getItem(STORAGE_KEY));
    return open && nameOf(open);
  };
  try {
    const wanted = allKept(stores).find((one) => one.name === id);
    flushWorkspacePersist();
    const state = useWorkspace.getState();
    const mine = sharedIn(JSON.stringify(toSave(state).full));
    if (mine && onlyHere(mine) && !isThere(nameOf(state))) return false;
    // Making room for this tab's project can have pushed out the very one that is asked for.
    if (!isThere(id) && !(wanted && keepEarlier(stores, named(id), wanted.text))) return false;
    tabShows(stores, named(id));
    reopening = true;
    return true;
  } catch {
    return false;
  }
}

const named = (id: string) => ({ projectId: null, workspaceInstanceId: id });

/** Said each time: the dialog told that it stays. */
function sayEarlierWent() {
  toast.warning("An earlier project is no longer kept.", {
    description: "This browser had no room for it beside the open one.",
    duration: 12_000,
  });
}

let warnedStorageFull = false;

/** Once per page load: the browser's copy stopped updating, which nothing else would show. */
function warnStorageFull(localOnly: boolean) {
  if (warnedStorageFull) return;
  warnedStorageFull = true;
  toast.warning("This browser is out of room for the project.", {
    description: localOnly
      ? "Changes since then are only in this tab and are lost if it reloads. Use Download zip in the file tree to keep them."
      : "Changes since then are only in this tab. Your account's saved copy is not affected.",
    duration: 12_000,
  });
}

let persistTimer: ReturnType<typeof setTimeout> | null = null;
const previewForce = new Set<string>();
function schedulePersist(delay = 180) {
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persist();
  }, delay);
}

/** Drop the copy in this browser so a deleted account cannot save it again. */
export function discardLocalProject() {
  if (typeof window === "undefined") return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  keepNewest(LocalUserData.browser(), 0);
  keepNewestEarlier(LocalUserData.browser(), 0);
  try {
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem("aperture-standing");
  } catch {
    // storage unavailable: the server copy is already gone
  }
}
export function flushWorkspacePersist() {
  if (typeof window === "undefined") return;
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  persist();
}

function safeIndex(files: Record<string, string>): ProjectSymbol[] {
  try {
    return symbolIndex(files);
  } catch {
    return [];
  }
}

let reindexTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleReindex() {
  if (reindexTimer) clearTimeout(reindexTimer);
  reindexTimer = setTimeout(() => {
    useWorkspace.getState().reindex();
  }, 420);
}

function syncTabs(files: Record<string, string>, openTabs: string[], activePath: string | null) {
  const tabs = openTabs.filter((p) => files[p] !== undefined);
  const active =
    activePath && files[activePath] !== undefined ? activePath : (tabs[tabs.length - 1] ?? null);
  return { openTabs: tabs, activePath: active };
}

function orderTabs(tabs: string[], pinned: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const path of pinned) {
    if (tabs.includes(path) && !seen.has(path)) {
      seen.add(path);
      out.push(path);
    }
  }
  for (const path of tabs) {
    if (!seen.has(path)) {
      seen.add(path);
      out.push(path);
    }
  }
  return out;
}

function remember(recent: string[], path: string): string[] {
  return [path, ...recent.filter((p) => p !== path)].slice(0, 8);
}

function withPath(list: string[], path: string) {
  return list.includes(path) ? list : [...list, path];
}

function seedFiles(files: Record<string, string>, name: string) {
  return applyStackMemory(files, name);
}

function validCommits(value: unknown, files: Record<string, string>): LocalCommit[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((row): row is LocalCommit => {
      if (!row || typeof row !== "object") return false;
      const commit = row as LocalCommit;
      return (
        typeof commit.id === "string" &&
        typeof commit.message === "string" &&
        Boolean(commit.before)
      );
    })
    .map(({ left, checked, ...rest }) => {
      const texts = validLeft(left, rest.before, files);
      const commit = typeof checked === "string" ? { ...rest, checked } : rest;
      return texts ? { ...commit, left: texts } : commit;
    })
    .slice(-20);
}

function validCopies(value: unknown): RunCopy[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is RunCopy => {
    if (!row || typeof row !== "object") return false;
    const copy = row as RunCopy;
    return typeof copy.id === "string" && typeof copy.label === "string";
  });
}

function validGithub(value: GithubOrigin | null | undefined): value is GithubOrigin {
  if (!value || typeof value.owner !== "string" || typeof value.repo !== "string") return false;
  if (typeof value.branch !== "string" || typeof value.sha !== "string") return false;
  return Boolean(value.stamps) && typeof value.stamps === "object";
}

const SEEDED_DEMO = seedFiles({ ...DEMO_FILES }, DEMO_WORKSPACE_NAME);

/**
 * Hash of an untouched editor, for deciding whether a local copy is worth
 * keeping. It must be taken after seeding: `applyStackMemory` rewrites the
 * rules file on the way in, so hashing `DEMO_FILES` would never match the
 * state a fresh editor is actually in.
 */
export const DEMO_SYNC_HASH = workspaceHash(DEMO_WORKSPACE_NAME, SEEDED_DEMO);

export const useWorkspace = create<WorkspaceState>((set, get) => {
  /** Puts a step last, in place of `known`: what was written last is what Undo last takes back. */
  function keepStep(step: Checkpoint, known?: Checkpoint) {
    const others = get().checkpoints.filter((c) => c !== known);
    set({ checkpoints: pushCheckpoint(others, step) });
  }

  /**
   * Runs what Apply writes, and keeps it for Undo: one checkpoint a reply, with each file that was applied
   * as it was before the reply changed it and as that left it.
   */
  function applyWithUndo(settled: string[], write: () => void) {
    const { files: was, messages } = get();
    write();
    const named = new Map<string, string>();
    messages.forEach((message, at) => {
      const edits = message.edits ?? [];
      const paths = edits.filter((e) => settled.includes(e.id)).map((e) => e.path);
      if (paths.length === 0) return;
      const known = get().checkpoints.find((c) => c.id === message.checkpointId);
      // Version 0.54.7 saved the files whose change still waits too: Undo would take back what is typed there.
      const applied = new Set(edits.filter((e) => e.status === "applied").map((e) => e.path));
      const before = Object.entries(known?.before ?? {}).filter(([path]) => applied.has(path));
      const asked = messages[at - 1];
      const step = {
        id: known?.id ?? `ck_${crypto.randomUUID()}`,
        createdAt: known?.createdAt ?? Date.now(),
        label:
          known?.label ??
          checkpointLabel(
            asked?.role === "user"
              ? askedFor(asked.content, messages.slice(0, at - 1))
              : edits[0]?.description,
          ),
        messageId: message.id,
        before: Object.fromEntries(before),
        left: known?.left,
      };
      named.set(message.id, step.id);
      keepStep(withWrite(step, paths, was, get().files), known);
    });
    set({
      messages: get().messages.map((m) =>
        named.has(m.id) ? { ...m, checkpointId: named.get(m.id) } : m,
      ),
    });
  }

  function recordCommit(
    descriptions: string[],
    paths: string[],
    before: Record<string, string | null>,
    messageId: string | null,
    editIds: string[] = [],
    rejectedIds: string[] = [],
    checked?: string,
  ) {
    if (paths.length === 0) return;
    const commit: LocalCommit = {
      id: `cm_${crypto.randomUUID()}`,
      createdAt: Date.now(),
      message: commitMessage(descriptions),
      paths,
      before,
      messageId,
      ...(editIds.length > 0 ? { editIds } : {}),
      ...(rejectedIds.length > 0 ? { rejectedIds } : {}),
      left: snapshotPaths(get().files, paths),
      after: stampsAfter(get().files, paths),
      ...(checked ? { checked } : {}),
    };
    set({ commits: [...get().commits, commit].slice(-20) });
  }

  /** The verdict on the change that waits, as it reads once that is applied. */
  function checksNow(): string | undefined {
    const picture = useIdeUi.getState().checkHint?.picture;
    return picture && appliedLine(picture);
  }

  /** Takes out the changes one took the place of. Gives their names. */
  function dropCopies({ drops, rejectIds }: ReturnType<typeof keepSet>): string {
    if (drops.length === 0) return "";
    const names = copyNames(
      get(),
      drops.map((drop) => drop.id),
    );
    const drop = new Set(rejectIds);
    set({
      messages: get().messages.map((m) => ({
        ...m,
        edits: m.edits?.map((e) => (drop.has(e.id) ? { ...e, status: "rejected" as const } : e)),
      })),
    });
    return names;
  }

  /** A whole change was applied. Says what went with that, and whose change is on screen now where there is another. */
  function sayApplied(files: number, { shown }: ReturnType<typeof keepSet>, dropped: string) {
    const open = openCopyIds(get().messages.flatMap((m) => m.edits ?? []));
    const next = activeCopyOf(open, get().activeCopyId);
    const said = [
      ...(dropped ? [`Dropped ${dropped}: Undo brings it back.`] : []),
      ...(open.length > 0 && next !== shown
        ? [`${copyNames(get(), [next])} still waits, and is shown now.`]
        : []),
    ];
    if (said.length > 0)
      toast.success(`Applied ${plural(files, "file")}`, { description: said.join(" ") });
  }

  function noteRefusal(path: string, description: string) {
    if (path === LESSONS_PATH) return;
    const line = refusalLine(path, description);
    if (!line) return;
    const next = rememberRefusal(get().refusals, line);
    if (next === get().refusals) return;
    set({ refusals: next });
  }

  function noteKept(path: string, description: string) {
    if (path === LESSONS_PATH) return;
    const line = keptLine(path, description);
    if (!line) return;
    const next = rememberRefusal(get().kept, line);
    if (next === get().kept) return;
    set({ kept: next });
  }

  /**
   * Writes one edit under check, and marks it applied with those it was built on (`settledBy`).
   * It keeps the texts it was applied with: what was typed while it waited is in both.
   */
  function applyOne(edit: ProposedEdit) {
    const settled = new Set(settledBy(get().messages, edit));
    const { oldText, newText } = edit;
    const marked = (messages: ChatMessage[]) =>
      messages.map((m) => ({
        ...m,
        edits: m.edits?.map((e) =>
          settled.has(e.id)
            ? { ...e, ...(e.id === edit.id && { oldText, newText }), status: "applied" as const }
            : e,
        ),
      }));
    if (edit.deleted) {
      get().deleteFile(edit.path);
      set({ messages: marked(get().messages) });
      return;
    }
    let files = { ...get().files, [edit.path]: edit.newText };
    const rules = findRules(files);
    if (!rules || rules.path !== edit.path) files = applyStackMemory(files, get().name);
    const openTabs = get().openTabs.includes(edit.path)
      ? get().openTabs
      : [...get().openTabs, edit.path];
    set({
      files,
      openTabs: orderTabs(openTabs, get().pinned),
      activePath: edit.path,
      previewPath: get().previewPath === edit.path ? null : get().previewPath,
      // Applying is the save: the change already ran its checks and stage hooks as staged.
      dirtyPaths: get().dirtyPaths.filter((p) => p !== edit.path),
      symbols: symbolIndex(files),
      messages: marked(get().messages),
      fileList: keepFileList(get().fileList, files),
    });
  }

  /** The files once something was taken back, with the tabs and marks of those that are still there. */
  function putBack(files: Record<string, string>, dirtyPaths: string[]) {
    const there = (path: string) => files[path] !== undefined;
    const preview = get().previewPath;
    return {
      ...withFiles(files, get().fileList),
      ...syncTabs(files, get().openTabs, get().activePath),
      pinned: get().pinned.filter(there),
      previewPath: preview && there(preview) ? preview : null,
      dirtyPaths: [...new Set(dirtyPaths)].filter(there),
      symbols: symbolIndex(files),
    };
  }

  function restoreCheckpoint(id: string, agreed?: string): Undone | null {
    knowOtherTab();
    const ck = get().checkpoints.find((c) => c.id === id);
    if (!ck) return null;
    const { files, newer, inTheWay } = takeBack(get().files, ck);
    const way = wayInWords(inTheWay);
    if (way && way !== agreed) return { ok: false, label: ck.label, inTheWay: way };
    const moved = ck.moved ?? [];
    for (const [from, to] of moved) if (get().files[to] !== undefined) moveFileKey(to, from);
    const typedIn = moved.map(([from]) => from).filter((path) => newer.includes(path));
    // The replies with a change that was applied in this very write: this one's, and those it settled too.
    const replies = (path: string) =>
      get().checkpoints.flatMap((c) => (sameWrite(c, ck, path) ? c.messageId : []));
    const commits = withoutWrites(get().commits, ck);
    // Dropped for a change of which nothing is left in the files now: it waits again too, as after Revert.
    const rejectedIds = get()
      .commits.filter((was) => !commits.some((commit) => commit.id === was.id))
      .flatMap((commit) => commit.rejectedIds ?? []);
    const undone = get().messages.map((m) => ({
      ...m,
      edits: editsAfterRevert(m.edits, { paths: [], editIds: [], rejectedIds }, m.id)?.map((e) =>
        e.status === "applied" && replies(e.path).includes(m.id) ? stagedAgain(e, ck) : e,
      ),
    }));
    set({
      ...putBack(files, [...get().dirtyPaths, ...typedIn]),
      messages: waitAgain(get(), { files, messages: undone }),
      checkpoints: withoutWrites(get().checkpoints, ck).filter((c) => c.id !== id),
      commits,
    });
    flushWorkspacePersist();
    return { ok: true, label: ck.label, newer };
  }

  function rememberFailedCheck(messageId: string | null, copyId?: string) {
    const hint = useIdeUi.getState().checkHint;
    const detail = hint?.detail ?? null;
    const edits = get().messages.flatMap((m) => m.edits ?? []);
    const grown = lessonAfterKeep(
      get().files[LESSONS_PATH] ?? "",
      detail,
      `lesson_keep_${messageId ?? "local"}`,
      {
        keepingLessons: false,
        alreadyPending: edits.some(
          (edit) => edit.status === "pending" && edit.path === LESSONS_PATH,
        ),
      },
    );
    if (!grown) return;
    if (edits.some((edit) => edit.id === grown.id)) return;
    const target =
      messageId && get().messages.some((m) => m.id === messageId)
        ? messageId
        : [...get().messages].reverse().find((m) => m.role === "assistant")?.id;
    if (!target) return;
    set({
      messages: get().messages.map((m) =>
        m.id === target
          ? {
              ...m,
              edits: [
                ...(m.edits ?? []),
                { ...grown, status: "pending" as const, ...(copyId ? { copyId } : {}) },
              ],
            }
          : m,
      ),
    });
  }

  return {
    opened: 0,
    name: DEMO_WORKSPACE_NAME,
    files: SEEDED_DEMO,
    fileList: fileListOf(SEEDED_DEMO),
    openTabs: ["src/store.ts", "src/index.ts"],
    recentPaths: ["src/store.ts", "src/index.ts"],
    activePath: "src/store.ts",
    previewPath: null,
    pinned: [],
    dirtyPaths: [],
    symbols: symbolIndex(DEMO_FILES),
    indexing: false,
    messages: [],
    checkpoints: [],
    commits: [],
    copies: [],
    activeCopyId: null,
    agentRunning: false,
    runningMode: null,
    selection: null,
    refusals: [],
    kept: [],
    revision: null,
    workspaceInstanceId: crypto.randomUUID(),
    projectId: null,
    syncedHash: null,
    sentSaves: [],
    syncState: "idle",
    github: null,

    hydrate: () => {
      if (typeof window === "undefined") return;
      followOtherTabs();
      try {
        const stores = LocalUserData.browser();
        const raw = keptForThisTab(stores) ?? localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw) as PersistShape;
          const storedFiles = validWorkspaceFiles(parsed.files, parsed.projectId);
          if (storedFiles) {
            const shared = sharedPart(parsed, storedFiles);
            const nextFiles = shared.files;
            const fallbackTabs = Object.keys(nextFiles).slice(0, 1);
            const nextTabs = Array.isArray(parsed.openTabs)
              ? parsed.openTabs.filter((p) => typeof p === "string" && nextFiles[p] !== undefined)
              : fallbackTabs;
            const tabs = nextTabs.length > 0 ? nextTabs : fallbackTabs;
            const nextActive =
              typeof parsed.activePath === "string" && nextFiles[parsed.activePath] !== undefined
                ? parsed.activePath
                : (tabs[0] ?? null);
            const nextPreview =
              typeof parsed.previewPath === "string" && nextFiles[parsed.previewPath] !== undefined
                ? parsed.previewPath
                : null;
            const nextPinned = (Array.isArray(parsed.pinned) ? parsed.pinned : []).filter(
              (p) => typeof p === "string" && nextFiles[p] !== undefined,
            );
            const nextRecent = (
              Array.isArray(parsed.recentPaths) ? parsed.recentPaths : tabs
            ).filter((p) => typeof p === "string" && nextFiles[p] !== undefined);
            saves.add(raw);
            tabShows(stores, shared);
            set({
              ...shared,
              fileList: fileListOf(nextFiles),
              openTabs: tabs,
              recentPaths: nextRecent.length ? nextRecent : tabs,
              activePath: nextActive,
              previewPath: nextPreview,
              pinned: nextPinned,
              activeCopyId: typeof parsed.activeCopyId === "string" ? parsed.activeCopyId : null,
              symbols: safeIndex(nextFiles),
              indexing: false,
              agentRunning: false,
              runningMode: null,
            });
            return;
          }
        }
      } catch {
        // keep demo
      }
      const files = get().files;
      set({ symbols: symbolIndex(files), indexing: false });
      // Nothing is saved yet, but this is what the tab began with: no work of its own.
      saves.last = JSON.stringify(toSave(get()).full);
    },

    loadDemo: () => {
      markProjectStarted();
      // The demo started over takes nobody's place.
      if (get().name !== DEMO_WORKSPACE_NAME) leaveOpenProject();
      const files = applyStackMemory({ ...DEMO_FILES }, DEMO_WORKSPACE_NAME);
      set({
        opened: get().opened + 1,
        name: DEMO_WORKSPACE_NAME,
        files,
        fileList: fileListOf(files),
        openTabs: ["src/store.ts", "src/index.ts"],
        recentPaths: ["src/store.ts", "src/index.ts"],
        activePath: "src/store.ts",
        previewPath: null,
        pinned: [],
        dirtyPaths: [],
        symbols: symbolIndex(files),
        messages: [],
        checkpoints: [],
        commits: [],
        copies: [],
        activeCopyId: null,
        selection: null,
        revision: null,
        workspaceInstanceId: crypto.randomUUID(),
        projectId: null,
        syncedHash: null,
        syncState: "idle",
        refusals: [],
        kept: [],
        agentRunning: false,
        runningMode: null,
        github: null,
      });
      schedulePersist();
    },

    loadProject: (name, incoming, source) => {
      const nextFiles = seedFiles(incoming, name);
      // Opening a different project detaches from whatever was saved: the next
      // save is a fresh write, not an edit on top of the old revision.
      const paths = Object.keys(nextFiles).sort();
      if (paths.length === 0) return;
      markProjectStarted();
      leaveOpenProject();
      useIdeUi.setState({ sidebarOpen: true });
      const preferred =
        paths.find((p) => /^(readme\.md|readme)$/i.test(p.split("/").pop() ?? "")) ??
        paths.find((p) => p === ".aperture.md") ??
        paths[0]!;
      set({
        opened: get().opened + 1,
        indexing: true,
        revision: null,
        workspaceInstanceId: crypto.randomUUID(),
        projectId: null,
        syncedHash: null,
        syncState: "idle",
        name,
        files: nextFiles,
        fileList: fileListOf(nextFiles),
        openTabs: [preferred],
        recentPaths: [preferred],
        activePath: preferred,
        previewPath: null,
        pinned: [],
        dirtyPaths: [],
        messages: [],
        checkpoints: [],
        commits: [],
        copies: [],
        activeCopyId: null,
        selection: null,
        refusals: [],
        kept: [],
        agentRunning: false,
        runningMode: null,
        github: source ? { ...source, stamps: stampFiles(nextFiles) } : null,
      });
      set({
        symbols: symbolIndex(nextFiles),
        indexing: false,
      });
      schedulePersist();
    },

    reindex: () => {
      const files = get().files;
      set({ indexing: true });
      set({ symbols: symbolIndex(files), indexing: false });
    },

    openFile: (path) => {
      const { files, openTabs, activePath, pinned, previewPath, recentPaths } = get();
      if (files[path] === undefined) return;
      const nextPreview = previewPath === path ? null : previewPath;
      const tabs = orderTabs(openTabs.includes(path) ? openTabs : [...openTabs, path], pinned);
      const recent = remember(recentPaths, path);
      if (activePath === path && openTabs.includes(path) && previewPath !== path) {
        set({ recentPaths: recent });
        schedulePersist();
        return;
      }
      set({ openTabs: tabs, activePath: path, previewPath: nextPreview, recentPaths: recent });
      schedulePersist();
    },

    openPreview: (path) => {
      const { files, openTabs, activePath, pinned, previewPath, recentPaths } = get();
      if (files[path] === undefined) return;
      const recent = remember(recentPaths, path);
      if (openTabs.includes(path) && previewPath !== path) {
        if (activePath === path) {
          set({ recentPaths: recent });
          schedulePersist();
          return;
        }
        set({ activePath: path, recentPaths: recent });
        schedulePersist();
        return;
      }
      if (previewPath === path) {
        set({ activePath: path, recentPaths: recent });
        schedulePersist();
        return;
      }
      const withoutOld = openTabs.filter((p) => p !== previewPath);
      const tabs = orderTabs(
        withoutOld.includes(path) ? withoutOld : [...withoutOld, path],
        pinned,
      );
      set({ openTabs: tabs, activePath: path, previewPath: path, recentPaths: recent });
      schedulePersist();
    },

    closeTab: (path) => {
      const tabs = get().openTabs.filter((p) => p !== path);
      const active = get().activePath === path ? (tabs[tabs.length - 1] ?? null) : get().activePath;
      const pinned = get().pinned.filter((p) => p !== path);
      const previewPath = get().previewPath === path ? null : get().previewPath;
      set({ openTabs: tabs, activePath: active, pinned, previewPath });
      schedulePersist();
    },

    setActive: (path) => {
      set({ activePath: path, recentPaths: remember(get().recentPaths, path) });
      schedulePersist();
    },

    pinTab: (path) => {
      const { files, openTabs, pinned, previewPath } = get();
      if (files[path] === undefined) return;
      const isPinned = pinned.includes(path);
      const nextPinned = isPinned ? pinned.filter((p) => p !== path) : [...pinned, path];
      const tabs = orderTabs(openTabs.includes(path) ? openTabs : [...openTabs, path], nextPinned);
      set({
        pinned: nextPinned,
        openTabs: tabs,
        previewPath: previewPath === path ? null : previewPath,
        activePath: path,
      });
      schedulePersist();
    },

    writeFile: (path, content) => {
      if (isSecretPath(path)) return;
      if (get().files[path] === content) return;
      const state = get();
      const previewPath = state.previewPath === path ? null : state.previewPath;
      set({
        ...writeWorkspaceFile(state.files, state.fileList, path, content),
        dirtyPaths: withPath(state.dirtyPaths, path),
        previewPath,
      });
      schedulePersist();
      scheduleReindex();
    },

    createFile: (path, content = "") => {
      const clean = safeRelPath(path);
      if (!clean || isSecretPath(clean)) return;
      let files = { ...get().files, [clean]: content };
      files = seedFiles(files, get().name);
      const openTabs = orderTabs(
        get().openTabs.includes(clean) ? get().openTabs : [...get().openTabs, clean],
        get().pinned,
      );
      set({
        files,
        fileList: keepFileList(get().fileList, files),
        openTabs,
        activePath: clean,
        previewPath: get().previewPath === clean ? null : get().previewPath,
        dirtyPaths: withPath(get().dirtyPaths, clean),
        symbols: symbolIndex(files),
      });
      schedulePersist();
    },

    deleteFile: (path) => {
      const files = { ...get().files };
      delete files[path];
      const openTabs = get().openTabs.filter((p) => p !== path);
      const active =
        get().activePath === path ? (openTabs[openTabs.length - 1] ?? null) : get().activePath;
      const pinned = get().pinned.filter((p) => p !== path);
      const previewPath = get().previewPath === path ? null : get().previewPath;
      const dirtyPaths = get().dirtyPaths.filter((p) => p !== path);
      set({
        files,
        fileList: keepFileList(get().fileList, files),
        openTabs,
        activePath: active,
        pinned,
        previewPath,
        dirtyPaths,
        symbols: symbolIndex(files),
      });
      schedulePersist();
    },

    moveFile: (from, to) => {
      const clean = safeRelPath(to);
      const text = get().files[from];
      if (!clean || isSecretPath(clean) || text === undefined || get().files[clean] !== undefined)
        return false;
      const files = { ...get().files, [clean]: text };
      delete files[from];
      const swap = (path: string) => (path === from ? clean : path);
      const previewPath = get().previewPath === from ? clean : get().previewPath;
      const activePath = get().activePath === from ? clean : get().activePath;
      moveFileKey(from, clean);
      set({
        files,
        fileList: keepFileList(get().fileList, files),
        openTabs: get().openTabs.map(swap),
        pinned: get().pinned.map(swap),
        recentPaths: get().recentPaths.map(swap),
        activePath,
        previewPath,
        dirtyPaths: withPath(
          get().dirtyPaths.filter((p) => p !== from),
          clean,
        ),
        symbols: symbolIndex(files),
      });
      schedulePersist();
      return true;
    },

    setSelection: (selection) => {
      const prev = get().selection;
      if (prev === selection) return;
      if (
        prev &&
        selection &&
        prev.path === selection.path &&
        prev.text === selection.text &&
        prev.fromLine === selection.fromLine &&
        prev.toLine === selection.toLine &&
        prev.empty === selection.empty
      ) {
        return;
      }
      set({ selection });
    },

    addMessage: (message) => {
      set({ messages: [...get().messages, message] });
      schedulePersist();
    },

    patchMessage: (id, patch) => {
      set({
        messages: get().messages.map((m) => (m.id === id ? { ...m, ...patch } : m)),
      });
      const keys = Object.keys(patch);
      const chatter =
        keys.length > 0 &&
        keys.every((key) => key === "status" || key === "content" || key === "traces");
      schedulePersist(chatter ? 1500 : 180);
    },

    setAgentRunning: (running, mode) =>
      set({ agentRunning: running, runningMode: running ? (mode ?? get().runningMode) : null }),

    applyEdit: ({ id }) => {
      knowOtherTab();
      if (!canApply(useIdeUi.getState().checkHint?.state)) return;
      const judged = editsUnderCheck(get());
      if (!checksMatch(useIdeUi.getState().checkHint?.verificationId, get().files, judged)) return;
      const edit = judged.find((row) => row.id === id);
      if (!edit || edit.clash || edit.notes?.length) return;
      // Part of a change that only works whole (a move, a rename across files): never on its own.
      if (needsTheRest(get().files, edit, judged)) return;
      if (!previewForce.has(edit.id)) {
        // Only what the staged text itself shows (parse, markup, imports). The
        // live preview's errors belong to the applied page, so a fix for the
        // very error it would be blocked by could never be applied.
        const notes = previewNotesForEdit(edit, get().files);
        if (notes.length) {
          set({
            messages: get().messages.map((m) => ({
              ...m,
              edits: m.edits?.map((e) => (e.id === edit.id ? { ...e, notes } : e)),
            })),
          });
          schedulePersist();
          return;
        }
      }
      const message = get().messages.find((m) => m.edits?.some((e) => e.id === edit.id));
      const checked = checksNow();
      const before = snapshotPaths(get().files, [edit.path]);
      const settled = settledBy(get().messages, edit);
      // With files of its change still waiting nothing is decided about the other copies.
      const whole = keepSet(get());
      const last = whole.apply.every((e) => settled.includes(e.id) || e.path === LESSONS_PATH);
      const kept = last ? whole : null;
      applyWithUndo(settled, () => applyOne(edit));
      recordCommit(
        [edit.description],
        [edit.path],
        before,
        message?.id ?? null,
        settled,
        kept?.rejectIds,
        // The checks judged the whole change: of one file of several they said nothing.
        judged.length === 1 ? checked : undefined,
      );
      previewForce.delete(edit.id);
      const dropped = kept ? dropCopies(kept) : "";
      if (edit.path !== LESSONS_PATH) rememberFailedCheck(message?.id ?? null, edit.copyId);
      if (kept) sayApplied(1, kept, dropped);
      flushWorkspacePersist();
    },

    rejectEdit: (editId) => {
      const live = get()
        .messages.flatMap((m) => m.edits ?? [])
        .find((row) => row.id === editId);
      if (live && live.status !== "pending") return;
      if (live) noteRefusal(live.path, live.description);
      set({
        messages: get().messages.map((m) => ({
          ...m,
          edits: m.edits?.map((e) => (e.id === editId ? { ...e, status: "rejected" as const } : e)),
        })),
      });
      schedulePersist();
    },

    applyAllPending: (opts) => {
      knowOtherTab();
      if (!mayApply(useIdeUi.getState().checkHint?.state, opts?.anyway)) return false;
      const judged = editsUnderCheck(get());
      if (!checksMatch(useIdeUi.getState().checkHint?.verificationId, get().files, judged))
        return false;
      const kept = keepSet(get());
      const pending = kept.apply;
      if (pending.length === 0) return false;
      // The last edit to each file is the one on screen, and holds those that waited before it:
      // a note a follow-up answered, or a break it fixed, must not hold up the change.
      if (judged.some((e) => e.clash || (e.notes?.length ?? 0) > 0)) return false;
      const bounced: Record<string, ProposedEdit["notes"]> = {};
      // Each file as it will be among the rest of this change: an import of a file the
      // change moves resolves once the moved file is written too.
      const together = overlayEdits(get().files, judged);
      for (const edit of judged) {
        if (previewForce.has(edit.id)) continue;
        // Static checks only; see applyEdit. The staged page's own render is in the check results.
        const notes = previewNotesForEdit(edit, together);
        if (notes.length) bounced[edit.id] = notes;
      }
      if (Object.keys(bounced).length) {
        set({
          messages: get().messages.map((m) => ({
            ...m,
            edits: m.edits?.map((e) => (bounced[e.id] ? { ...e, notes: bounced[e.id] } : e)),
          })),
        });
        schedulePersist();
        return false;
      }
      const owned = pending.map((edit) => edit.id);
      const paths = judged.map((edit) => edit.path);
      const checked = checksNow();
      const before = snapshotPaths(get().files, paths);
      applyWithUndo(owned, () => judged.forEach(applyOne));
      for (const edit of judged) {
        previewForce.delete(edit.id);
        noteKept(edit.path, edit.description);
      }
      recordCommit(
        judged.map((edit) => edit.description),
        paths,
        before,
        [...get().messages]
          .reverse()
          .find((m) => m.edits?.some((e) => pending.some((p) => p.id === e.id)))?.id ?? null,
        owned,
        kept.rejectIds,
        checked,
      );
      const dropped = dropCopies(kept);
      if (!paths.every((path) => path === LESSONS_PATH)) {
        const owner = [...get().messages]
          .reverse()
          .find((m) => m.edits?.some((e) => pending.some((p) => p.id === e.id)));
        rememberFailedCheck(owner?.id ?? null, pending.find((edit) => edit.copyId)?.copyId);
      }
      sayApplied(paths.length, kept, dropped);
      flushWorkspacePersist();
      return true;
    },

    rejectAllPending: () => {
      const { apply } = keepSet(get());
      for (const edit of apply) noteRefusal(edit.path, edit.description);
      const ids = new Set(apply.map((edit) => edit.id));
      set({
        messages: get().messages.map((m) => ({
          ...m,
          edits: m.edits?.map((e) =>
            e.status === "pending" && ids.has(e.id) ? { ...e, status: "rejected" as const } : e,
          ),
        })),
      });
      schedulePersist();
    },

    dropHunkAt: (editId, line) => {
      const edit = editsUnderCheck(get()).find((e) => e.id === editId);
      if (!edit) return;
      if (edit.clash) {
        toast("Choose which lines to keep first");
        return;
      }
      const anchors = hunkAnchorLines(edit);
      const index = hunkIndexAt(anchors, line);
      const hunks = hunksFromDiff(edit.oldText, edit.newText);
      const hunk = hunks[index];
      if (!hunk) return;
      // A removed file is one change: dropping any of it keeps the file.
      if (hunks.length <= 1 || edit.deleted) {
        get().rejectEdit(editId);
        return;
      }
      const nextText = dropHunk(edit.oldText, edit.newText, index);
      if (nextText === edit.oldText) {
        get().rejectEdit(editId);
        return;
      }
      noteRefusal(edit.path, `a hunk of ${edit.description}`);
      const notes = notesLeft(edit, nextText);
      // The lines were counted in the file as it is now.
      const { oldText } = edit;
      set({
        messages: get().messages.map((m) => ({
          ...m,
          edits: m.edits?.map((e) =>
            e.id === editId ? { ...e, oldText, newText: nextText, notes } : e,
          ),
        })),
      });
      schedulePersist();
    },

    settleClash: (editId, keep) => {
      const judged = editsUnderCheck(get());
      const edit = judged.find((e) => e.id === editId);
      if (!edit?.clash) return;
      // The file it was moved from: the answer is on that text as it is now.
      const from = judged.find((e) => e.deleted && !e.clash && e.path === edit.movedFrom);
      const { oldText } = edit;
      const newText = keep === "mine" ? edit.clash.mine : edit.newText;
      if (keep === "mine")
        noteRefusal(
          edit.path,
          newText === null ? edit.description : `a hunk of ${edit.description}`,
        );
      // Nothing of it is left: it goes, with those it was built on.
      const gone = new Set(newText === null ? settledBy(get().messages, edit) : []);
      const notes = newText === null ? [] : notesLeft(edit, newText);
      set({
        messages: get().messages.map((m) => ({
          ...m,
          edits: m.edits?.map((e) => {
            if (gone.has(e.id)) return { ...e, status: "rejected" as const };
            if (newText !== null && e.id === from?.id) return { ...e, oldText: from.oldText };
            return e.id === editId && newText !== null ? { ...e, oldText, newText, notes } : e;
          }),
        })),
      });
      schedulePersist();
    },

    clearPendingNotes: (editId) => {
      for (const message of get().messages) {
        for (const edit of message.edits ?? []) {
          if (edit.status !== "pending" || (editId && edit.id !== editId)) continue;
          previewForce.add(edit.id);
          for (const note of edit.notes ?? []) noteRefusal(edit.path, `review note: ${note.text}`);
        }
      }
      set({
        messages: get().messages.map((m) => ({
          ...m,
          edits: m.edits?.map((e) =>
            e.status === "pending" && (!editId || e.id === editId) ? { ...e, notes: [] } : e,
          ),
        })),
      });
      schedulePersist();
    },

    dismissNote: (editId, noteId) => {
      const edit = get()
        .messages.flatMap((m) => m.edits ?? [])
        .find((row) => row.id === editId);
      const note = edit?.notes?.find((row) => row.id === noteId);
      if (edit && note) noteRefusal(edit.path, `review note: ${note.text}`);
      // Read and dismissed, it is not put back by the next press of Apply.
      if (note && isPreviewNote(note)) previewForce.add(editId);
      set({
        messages: get().messages.map((m) => ({
          ...m,
          edits: m.edits?.map((e) =>
            e.id === editId
              ? { ...e, notes: (e.notes ?? []).filter((row) => row.id !== noteId) }
              : e,
          ),
        })),
      });
      schedulePersist();
    },

    undoCheckpoint: restoreCheckpoint,

    changeFiles: (paths, label, write, { moved, into } = {}) => {
      const was = get().files;
      write();
      const known = get().checkpoints.find((c) => c.id === into);
      const step = known ?? {
        id: `ck_${crypto.randomUUID()}`,
        createdAt: Date.now(),
        label,
        messageId: null,
        before: {},
        ...(moved ? { moved } : {}),
      };
      keepStep(withWrite(step, paths, was, get().files), known);
      schedulePersist();
      return step.id;
    },

    revertCommit: (id) => {
      knowOtherTab();
      const list = get().commits;
      if (!list.some((commit) => commit.id === id))
        return { ok: false, error: "This was already taken back." };
      const last = list[list.length - 1];
      if (!last || last.id !== id)
        return { ok: false, error: "Only the latest commit can be reverted." };
      // Saved before `left` was kept: a file that changed since cannot be told apart from the commit.
      const changed = revertConflicts(last, get().files).filter(
        (path) => !Object.hasOwn(last.left ?? {}, path),
      );
      if (changed.length > 0) {
        const more = changed.length > 1 ? ` and ${changed.length - 1} more` : "";
        return {
          ok: false,
          error: `${changed[0]}${more} changed after this commit. Reverting would lose those edits. Undo them first, or keep the commit.`,
        };
      }
      const { files, newer, inTheWay } = takeBack(get().files, last);
      if (inTheWay.length > 0) {
        const error = `${wayInWords(inTheWay)} Undo that first, or keep the commit.`;
        return { ok: false, error };
      }
      const undone = get().messages.map((m) => ({
        ...m,
        edits: editsAfterRevert(m.edits, last, m.id),
      }));
      set({
        ...putBack(files, [...get().dirtyPaths, ...last.paths]),
        commits: list.slice(0, -1),
        checkpoints: withoutWrites(get().checkpoints, last),
        messages: waitAgain(get(), { files, messages: undone }),
      });
      flushWorkspacePersist();
      return { ok: true, commit: last, newer };
    },

    markSaved: (paths) => {
      const dirtyPaths = get().dirtyPaths.filter((p) => !paths.includes(p));
      if (dirtyPaths.length === get().dirtyPaths.length) return;
      set({ dirtyPaths });
      schedulePersist();
    },

    markSynced: (revision, hash) => {
      set({ revision, syncedHash: hash, syncState: "saved" });
      schedulePersist();
    },

    adoptRemote: (name, files, revision, projectId) => {
      const previous = get();
      const adoption = projectAdoption(previous.projectId, projectId, previous.files, files);
      const { sameProject } = adoption;
      const seeded = seedFiles(adoption.files, name);
      const tabs = Object.keys(seeded).slice(0, 1);
      set({
        opened: get().opened + 1,
        name,
        ...withFiles(seeded, sameProject ? previous.fileList : []),
        ...(sameProject
          ? {}
          : {
              messages: [],
              checkpoints: [],
              commits: [],
              copies: [],
              activeCopyId: null,
              refusals: [],
              kept: [],
              selection: null,
              agentRunning: false,
              runningMode: null,
            }),
        openTabs: tabs,
        recentPaths: tabs,
        activePath: tabs[0] ?? null,
        previewPath: null,
        pinned: [],
        dirtyPaths: [],
        symbols: symbolIndex(seeded),
        revision,
        workspaceInstanceId: crypto.randomUUID(),
        projectId,
        syncedHash: workspaceHash(name, withoutSecrets(seeded)),
        syncState: "saved",
        github: null,
      });
      schedulePersist();
    },

    setSyncState: (state) => set({ syncState: state }),

    setProjectId: (projectId) => {
      set({ projectId });
      schedulePersist();
    },

    setGithub: (github) => {
      set({ github });
      schedulePersist();
    },

    forkCopy: (label, task) => {
      const id = `cp_${crypto.randomUUID()}`;
      const copies = [...get().copies];
      let messages = get().messages;
      const pending = messages
        .flatMap((m) => m.edits ?? [])
        .some((e) => e.status === "pending" && !e.copyId);
      if (pending) {
        const legacy = `cp_${crypto.randomUUID()}`;
        const label = newLabel(labelOf(messages, null), { messages, copies });
        copies.push({ id: legacy, label, createdAt: Date.now() });
        messages = messages.map((m) => {
          if (!m.edits?.some((e) => e.status === "pending" && !e.copyId)) return m;
          return {
            ...m,
            copyId: m.copyId ?? legacy,
            edits: m.edits?.map((e) =>
              e.status === "pending" && !e.copyId ? { ...e, copyId: legacy } : e,
            ),
          };
        });
      }
      const name = newLabel(label, { messages, copies });
      copies.push({ id, label: name, createdAt: Date.now(), ...(task && { task }) });
      set({ copies: copiesToKeep(copies, messages), messages, activeCopyId: id });
      schedulePersist();
      return id;
    },

    setActiveCopy: (id) => {
      if (get().activeCopyId === id) return;
      set({ activeCopyId: id });
      schedulePersist();
    },

    clearChat: () => {
      set({ messages: clearedChat(get().messages, get().agentRunning) });
      schedulePersist();
    },

    recordLesson: (messageId, score, note) => {
      const message = get().messages.find((row) => row.id === messageId);
      if (!message || message.role !== "assistant") return;
      const line = (note.trim() || (score === "up" ? "Keep this approach." : "")).slice(0, 240);
      if (!line) return;
      const next = upsertLesson(get().files[LESSONS_PATH] ?? "", messageId, score, line);
      get().writeFile(LESSONS_PATH, next);
      get().patchMessage(messageId, { lesson: score });
    },

    clearLesson: (messageId) => {
      const current = get().files[LESSONS_PATH];
      if (current) {
        const next = removeLesson(current, messageId);
        if (lessonsForPrompt(next).trim()) get().writeFile(LESSONS_PATH, next);
        else get().deleteFile(LESSONS_PATH);
      }
      get().patchMessage(messageId, { lesson: undefined });
    },

    syncStackMemory: () => {
      const files = seedFiles(get().files, get().name);
      if (files === get().files) return;
      set({ ...withFiles(files, get().fileList) });
      schedulePersist();
    },
  };
});
