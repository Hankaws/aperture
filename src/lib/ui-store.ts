import { create } from "zustand";
import type { DesignCapture } from "@/lib/workspace/design-mode";
import type { JobRecord } from "@/lib/jobs/types";
import {
  applyAppearance,
  readDensity,
  readTheme,
  type Density,
  type EditorTheme,
} from "@/lib/appearance";
import { answersFromReplay, type AnswerMode, type OwnModels } from "@/lib/agent/own-model";
import type { AttemptSnap } from "@/lib/workspace/attempt";
import {
  DEFAULT_LAYOUT_PREFS,
  LAYOUT_PREFS_KEY,
  PANEL_SIZES_PREFIX,
  parseLayoutPrefs,
  type LayoutPrefs,
  type PreviewDock,
} from "@/lib/layout-prefs";
import type { ReferencesResult } from "@/lib/workspace/ts-service";
import { pictureKey, type CheckPicture } from "@/lib/workspace/verdict";

/** Real tsc on the staged change, for the margin: issues after and before, and parse errors after. */
export type TscFindings = {
  after: Record<string, string[]>;
  before: Record<string, string[]>;
  parse?: Record<string, string[]>;
};

/** What the staged checks say. `verificationId` is what they judged; Apply recomputes it. */
export type CheckHint = {
  state: "running" | "clear" | "failed";
  path?: string;
  detail?: string;
  prompt?: string;
  verificationId?: string;
  /** The verdict's headline, so Composer can say the same sentence as the strip. */
  headline?: string;
  /** Every check is in. A red row can arrive first; Composer waits for this before it repeats the verdict. */
  settled?: boolean;
  /** Nothing fails, and a note or a choice is open: the headline says that, and not that it is safe. */
  open?: boolean;
  /** The four counts, so the bot can show the same picture as the strip. */
  picture?: CheckPicture;
};

const CREW_KEY = "aperture-crew";

function elementLabel(capture: DesignCapture): string {
  const id = capture.elementId ? `#${capture.elementId}` : "";
  const text = capture.text.replace(/\s+/g, " ").trim().slice(0, 60);
  return `${capture.tag}${id} ${capture.selector}${text ? ` "${text}"` : ""}`
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
}

function readCrew(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CREW_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || !parsed.every((x) => typeof x === "string")) return [];
    return parsed.filter((x) => x.length > 0 && x.length < 80).slice(0, 6);
  } catch {
    return [];
  }
}

const RUN_SCRIPTS_KEY = "aperture-run-preview-scripts";

function readRunScripts(): boolean {
  try {
    return window.localStorage.getItem(RUN_SCRIPTS_KEY) === "1";
  } catch {
    return false;
  }
}

function persistCrew(ids: string[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CREW_KEY, JSON.stringify(ids));
  } catch {
    // quota
  }
}

/** `endLine`: select whole lines, from `line`'s start to this one's end. */
export type Reveal = {
  path: string;
  line: number;
  col?: number;
  length?: number;
  endLine?: number;
};
export type MobilePane = "files" | "editor" | "agent";

type IdeUiState = {
  sidebarOpen: boolean;
  /**
   * The file tree is closed only because there is no project to show yet. Nobody asked for that,
   * so it is not saved as this device's layout, and the project that comes opens it.
   */
  treeAwaitsProject: boolean;
  /** What the left sidebar shows: the file tree, find and replace, references, or the project's problems. */
  sidebarView: "files" | "search" | "references" | "problems";
  /** The last Shift+F12: a name and every place it is used. */
  references: ReferencesResult | null;
  /** Bumped to put the cursor in the Search view's box. */
  searchFocusTick: number;
  chatOpen: boolean;
  commandOpen: boolean;
  helpOpen: boolean;
  newFileOpen: boolean;
  /** The file the Rename dialog is open for. */
  renamePath: string | null;
  githubOpen: boolean;
  /** Send to GitHub, for a project that came from there. */
  sendOpen: boolean;
  inlineOpen: boolean;
  historyOpen: boolean;
  /** Real `tsc` on the staged change, per file: with the change, and as the files are now. For the margin. */
  tscFindings: TscFindings | null;
  /** The agent board: every run in this workspace, by stage. */
  boardOpen: boolean;
  /** The run a Needs you row opened, so the board can scroll to it. */
  boardFocusId: string | null;
  /** An editor run to apply once its checks are clear. Not remembered. */
  applyRunId: string | null;
  /** Background jobs as the Composer panel last loaded them, so the board can show them too. */
  boardJobs: JobRecord[];
  debug: boolean;
  designOpen: boolean;
  /** The workspace whose first page opens the preview by itself. Not remembered. */
  previewAwaits: string | null;
  codePeek: boolean;
  previewDock: PreviewDock;
  swapSides: boolean;
  /** Bumped by `resetLayout` so resizable groups remount at their default sizes. */
  layoutEpoch: number;
  /** What the server answers Composer from (own-model.ts). */
  aiMode: AnswerMode;
  /** The server has said what `aiMode` is, or could not. */
  aiModeKnown: boolean;
  /** The signed-in person's account as last read, for what the demo gives them. */
  aiAccount: OwnModels | null;
  /** Composer answers this person from recorded runs, not a model. Follows the two above. */
  aiReplay: boolean;
  /** Errors TypeScript finds in the open file; null when it has not looked (not TypeScript, or not loaded). */
  typeErrors: number | null;
  captures: DesignCapture[];
  previewErrors: string[];
  runPreviewScripts: boolean;
  mobilePane: MobilePane;
  theme: EditorTheme;
  density: Density;
  composerUnread: boolean;
  /** What the staged checks say, so Composer can suggest Apply or Open. */
  checkHint: CheckHint | null;
  /** Attempt 1, kept after Send back so a second red try can be shown beside it. */
  failedAttempt: AttemptSnap | null;
  /** Why ghost text is not showing. Empty when a suggestion arrived or none was asked for. */
  tabNote: string | null;
  lastCheck: { label: string; detail: string } | null;
  /** The last page element the user clicked in Design Mode. */
  lastElement: string | null;
  /** Where to put the cursor in a file: a line, or a match on it (`col`, `length`) to select. */
  reveal: Reveal | null;
  findTick: number;
  steerQueue: string[];
  /** An instruction from the summoned bot ("Have Composer do it"), for Composer to send. */
  composerHandoff: string | null;
  /** Why the last hand-off could not run (signed out, no key, the plan); null when it ran. */
  handoffBlocked: string | null;
  /** An example from the empty start, dropped into Composer. Not remembered. */
  composerSeed: string | null;
  crewIds: string[];
  toggleSidebar: () => void;
  toggleChat: () => void;
  setChatOpen: (open: boolean) => void;
  setCommandOpen: (open: boolean) => void;
  setHelpOpen: (open: boolean) => void;
  setNewFileOpen: (open: boolean) => void;
  setRenamePath: (path: string | null) => void;
  setGithubOpen: (open: boolean) => void;
  setSendOpen: (open: boolean) => void;
  setInlineOpen: (open: boolean) => void;
  setHistoryOpen: (open: boolean) => void;
  setBoardOpen: (open: boolean) => void;
  setBoardFocusId: (id: string | null) => void;
  setApplyRunId: (id: string | null) => void;
  setTscFindings: (findings: TscFindings | null) => void;
  setBoardJobs: (jobs: JobRecord[]) => void;
  setDebug: (on: boolean) => void;
  setDesignOpen: (open: boolean) => void;
  setCodePeek: (open: boolean) => void;
  setPreviewDock: (dock: PreviewDock) => void;
  setSwapSides: (swap: boolean) => void;
  resetLayout: () => void;
  addCapture: (capture: DesignCapture) => void;
  setPreviewErrors: (errors: string[]) => void;
  setRunPreviewScripts: (on: boolean) => void;
  updateCapture: (id: string, patch: Partial<DesignCapture>) => void;
  removeCapture: (id: string) => void;
  clearCaptures: () => void;
  setMobilePane: (pane: MobilePane) => void;
  setTheme: (theme: EditorTheme) => void;
  setDensity: (density: Density) => void;
  setComposerUnread: (on: boolean) => void;
  setCheckHint: (hint: CheckHint | null) => void;
  setFailedAttempt: (attempt: AttemptSnap | null) => void;
  setTabNote: (note: string | null) => void;
  setLastCheck: (check: { label: string; detail: string } | null) => void;
  setReveal: (reveal: Reveal | null) => void;
  setSidebarView: (view: "files" | "search") => void;
  /** Opens the sidebar on Search with the cursor in its box. */
  openSearch: () => void;
  openReferences: (found: ReferencesResult) => void;
  /** Opens the sidebar on Problems: every type error in the project. */
  openProblems: () => void;
  requestFind: () => void;
  enqueueSteer: (text: string) => void;
  shiftSteer: () => string | undefined;
  dropSteer: (index: number) => void;
  clearSteer: () => void;
  /** Opens Composer and has it send this, as if typed: Composer makes the change and checks it. */
  handToComposer: (text: string | null) => void;
  setComposerSeed: (text: string | null) => void;
  setCrew: (ids: string[]) => void;
};

export const useIdeUi = create<IdeUiState>((set) => ({
  sidebarOpen: true,
  treeAwaitsProject: false,
  sidebarView: "files",
  references: null,
  searchFocusTick: 0,
  chatOpen: true,
  commandOpen: false,
  helpOpen: false,
  newFileOpen: false,
  renamePath: null,
  githubOpen: false,
  sendOpen: false,
  inlineOpen: false,
  historyOpen: false,
  boardOpen: false,
  boardFocusId: null,
  applyRunId: null,
  tscFindings: null,
  boardJobs: [],
  debug: false,
  designOpen: false,
  previewAwaits: null,
  codePeek: false,
  previewDock: DEFAULT_LAYOUT_PREFS.previewDock,
  swapSides: DEFAULT_LAYOUT_PREFS.swapSides,
  layoutEpoch: 0,
  aiMode: "model",
  aiModeKnown: false,
  aiAccount: null,
  aiReplay: false,
  typeErrors: null,
  captures: [],
  previewErrors: [],
  runPreviewScripts: false,
  mobilePane: "editor",
  theme: "cursor",
  density: "compact",
  composerUnread: false,
  checkHint: null,
  failedAttempt: null,
  tabNote: null,
  lastCheck: null,
  lastElement: null,
  reveal: null,
  findTick: 0,
  steerQueue: [],
  composerHandoff: null,
  handoffBlocked: null,
  composerSeed: null,
  crewIds: [],
  toggleSidebar: () => set((s) => ({ sidebarOpen: !s.sidebarOpen, treeAwaitsProject: false })),
  toggleChat: () => set((s) => ({ chatOpen: !s.chatOpen })),
  setChatOpen: (open) =>
    set((s) => ({ chatOpen: open, composerUnread: open ? false : s.composerUnread })),
  setCommandOpen: (open) => set({ commandOpen: open }),
  setHelpOpen: (open) => set({ helpOpen: open }),
  setNewFileOpen: (open) => set({ newFileOpen: open }),
  setRenamePath: (path) => set({ renamePath: path }),
  setGithubOpen: (open) => set({ githubOpen: open }),
  setSendOpen: (open) => set({ sendOpen: open }),
  setInlineOpen: (open) => set({ inlineOpen: open }),
  setHistoryOpen: (open) => set({ historyOpen: open }),
  setBoardOpen: (open) => set({ boardOpen: open }),
  setBoardFocusId: (id) => set({ boardFocusId: id }),
  setApplyRunId: (id) => set({ applyRunId: id }),
  setTscFindings: (tscFindings) => set({ tscFindings }),
  setBoardJobs: (jobs) => set({ boardJobs: jobs }),
  setRunPreviewScripts: (on) => {
    // Off by default and remembered per browser: turning it on is a deliberate
    // act, so it should not silently reset, nor silently follow a shared link.
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(RUN_SCRIPTS_KEY, on ? "1" : "0");
      } catch {
        // quota
      }
    }
    set({ runPreviewScripts: on, previewErrors: [] });
  },
  setDebug: (on) => {
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem("aperture-debug", on ? "1" : "0");
      } catch {
        // quota
      }
    }
    set({ debug: on });
  },
  // The preview opens beside the code (or wherever the user docked it); it no
  // longer hides the file tree, which made the editor feel like it vanished.
  setDesignOpen: (open) =>
    set((s) => ({
      designOpen: open,
      codePeek: false,
      mobilePane: open ? "editor" : s.mobilePane,
    })),
  setCodePeek: (open) => set({ codePeek: open }),
  setPreviewDock: (dock) => set({ previewDock: dock, codePeek: false }),
  setSwapSides: (swap) => set({ swapSides: swap }),
  resetLayout: () => {
    if (typeof window !== "undefined") {
      try {
        const keys: string[] = [];
        for (let i = 0; i < window.localStorage.length; i += 1) {
          const key = window.localStorage.key(i);
          if (key?.startsWith(PANEL_SIZES_PREFIX)) keys.push(key);
        }
        for (const key of keys) window.localStorage.removeItem(key);
      } catch {
        // storage unavailable: the in-memory reset below still applies
      }
    }
    set((s) => ({ ...DEFAULT_LAYOUT_PREFS, codePeek: false, layoutEpoch: s.layoutEpoch + 1 }));
  },
  addCapture: (capture) =>
    set((s) => ({
      captures: [...s.captures, capture].slice(-8),
      lastElement: elementLabel(capture),
    })),
  setPreviewErrors: (errors) =>
    set((s) => {
      const next = [...new Set(errors.map((row) => row.trim()).filter(Boolean))].slice(0, 6);
      if (
        s.previewErrors.length === next.length &&
        s.previewErrors.every((row, i) => row === next[i])
      )
        return s;
      return { previewErrors: next };
    }),
  updateCapture: (id, patch) =>
    set((s) => ({
      captures: s.captures.map((c) => (c.id === id ? { ...c, ...patch } : c)),
    })),
  removeCapture: (id) => set((s) => ({ captures: s.captures.filter((c) => c.id !== id) })),
  clearCaptures: () => set({ captures: [] }),
  setMobilePane: (pane) =>
    set((s) => {
      const unread = pane === "agent" ? false : s.composerUnread;
      if (s.mobilePane === pane && s.composerUnread === unread) return s;
      return { mobilePane: pane, composerUnread: unread };
    }),
  setTheme: (theme) => {
    set((s) => {
      applyAppearance(theme, s.density);
      return { theme };
    });
  },
  setDensity: (density) => {
    set((s) => {
      applyAppearance(s.theme, density);
      return { density };
    });
  },
  setComposerUnread: (on) => set({ composerUnread: on }),
  setCheckHint: (hint) =>
    set((s) => {
      if (
        s.checkHint?.state === hint?.state &&
        s.checkHint?.path === hint?.path &&
        s.checkHint?.detail === hint?.detail &&
        s.checkHint?.prompt === hint?.prompt &&
        s.checkHint?.verificationId === hint?.verificationId &&
        s.checkHint?.headline === hint?.headline &&
        s.checkHint?.settled === hint?.settled &&
        pictureKey(s.checkHint?.picture) === pictureKey(hint?.picture)
      )
        return s;
      return { checkHint: hint };
    }),
  setFailedAttempt: (attempt) =>
    set((s) => (s.failedAttempt === attempt ? s : { failedAttempt: attempt })),
  setTabNote: (note) => set((s) => (s.tabNote === note ? s : { tabNote: note })),
  setLastCheck: (check) => set({ lastCheck: check }),
  setReveal: (reveal) => set({ reveal }),
  setSidebarView: (view) => set({ sidebarView: view }),
  openSearch: () =>
    set((s) => ({
      sidebarOpen: true,
      sidebarView: "search",
      mobilePane: "files",
      searchFocusTick: s.searchFocusTick + 1,
    })),
  openReferences: (found) =>
    set({ sidebarOpen: true, sidebarView: "references", mobilePane: "files", references: found }),
  openProblems: () => set({ sidebarOpen: true, sidebarView: "problems", mobilePane: "files" }),
  requestFind: () => set((s) => ({ findTick: s.findTick + 1 })),
  enqueueSteer: (text) =>
    set((s) => {
      const line = text.trim();
      if (!line) return s;
      return { steerQueue: [...s.steerQueue, line].slice(-5) };
    }),
  shiftSteer: () => {
    let first: string | undefined;
    set((s) => {
      first = s.steerQueue[0];
      return { steerQueue: s.steerQueue.slice(1) };
    });
    return first;
  },
  dropSteer: (index) => set((s) => ({ steerQueue: s.steerQueue.filter((_, i) => i !== index) })),
  clearSteer: () => set({ steerQueue: [] }),
  handToComposer: (text) =>
    set(
      text?.trim()
        ? { composerHandoff: text.trim(), handoffBlocked: null, chatOpen: true }
        : { composerHandoff: null },
    ),
  setComposerSeed: (text) => set({ composerSeed: text }),
  setCrew: (ids) => {
    const crewIds = ids.slice(0, 6);
    persistCrew(crewIds);
    set({ crewIds });
  },
}));

function readLayoutPrefs(): LayoutPrefs {
  try {
    return parseLayoutPrefs(window.localStorage.getItem(LAYOUT_PREFS_KEY));
  } catch {
    return { ...DEFAULT_LAYOUT_PREFS };
  }
}

let layoutPersistence: (() => void) | null = null;

/** Save layout prefs whenever they change, however they were set (toggles, shortcuts, `setState`). */
function persistLayoutPrefs() {
  if (layoutPersistence) return;
  layoutPersistence = useIdeUi.subscribe((s, prev) => {
    if (
      s.sidebarOpen === prev.sidebarOpen &&
      s.chatOpen === prev.chatOpen &&
      s.previewDock === prev.previewDock &&
      s.swapSides === prev.swapSides
    ) {
      return;
    }
    const prefs: LayoutPrefs = {
      sidebarOpen: s.sidebarOpen || s.treeAwaitsProject,
      chatOpen: s.chatOpen,
      previewDock: s.previewDock,
      swapSides: s.swapSides,
    };
    try {
      window.localStorage.setItem(LAYOUT_PREFS_KEY, JSON.stringify(prefs));
    } catch {
      // quota
    }
  });
}

export function hydrateAppearance() {
  const theme = readTheme();
  const density = readDensity();
  applyAppearance(theme, density);
  useIdeUi.setState({
    theme,
    density,
    crewIds: readCrew(),
    runPreviewScripts: readRunScripts(),
    ...readLayoutPrefs(),
  });
  persistLayoutPrefs();
}

/** Notes what the server answers from, or whose account is open, and works out `aiReplay` again. */
export function noteAnswers(
  next: Partial<{ aiMode: AnswerMode; aiAccount: OwnModels | null }>,
): void {
  useIdeUi.setState((s) => {
    const { aiMode, aiAccount } = { ...s, ...next };
    return { aiMode, aiAccount, aiReplay: answersFromReplay(aiMode, aiAccount) };
  });
}
