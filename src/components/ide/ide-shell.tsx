import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Code2, FolderTree, Keyboard, Menu, Search, Sparkles } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { FileTree } from "./file-tree";
import { EditorColumn } from "./editor-column";
import { GithubSend } from "./github-send";
import { StatusBar } from "./status-bar";
import { AgentPanel } from "./agent-panel";
import { CommandPalette } from "./command-palette";
import { InlineEdit } from "./inline-edit";
import { HelpDialog, NewFileDialog, RenameFileDialog } from "./overlays";
import { HistoryDialog } from "./history-dialog";
import { AgentBoard } from "./agent-board";
import { runSaveHooks } from "./save-hooks";
import { OpenProjectHost } from "./open-project";
import { useSignedOutWork } from "./use-signed-out-work";
import { useSummonBridge } from "./summon-bridge";
import { SummonButton } from "@/components/bot/summon";
import { useOpenSidebar } from "@/components/app/sidebar-context";
import { PreviewToggle } from "./tab-bar";
import { LayoutMenu, PanelToggles } from "./layout-controls";
import { Button } from "@/components/ui/button";
import { PanelBoundary } from "@/components/ui/panel-boundary";
import { getAiStatus } from "@/lib/agent/api";
import { useAccount, modelCaption } from "@/lib/billing/use-account";
import { listPendingEdits } from "@/lib/workspace/edits";
import { pendingForRun } from "@/lib/workspace/copies";
import { jumpReview } from "@/lib/editor/review-jump";
import { useIdeUi, hydrateAppearance, noteAnswers } from "@/lib/ui-store";
import {
  hydrateProjectOnce,
  projectFaceNow,
  useProjectFace,
} from "@/lib/workspace/use-project-face";
import { useIsDesktop } from "@/lib/use-is-desktop";
import { RESIZE_TARGET, usePanelLayout } from "@/lib/use-panel-layout";
import { usePillRoom } from "./use-pill-room";
import { cn, isModEvent, modSymbol } from "@/lib/utils";
import { followAnswers } from "@/lib/agent/at-work";
import { useWorkspace } from "@/lib/workspace/store";
import { saveWorkspaceNow } from "@/lib/workspace/sync-controller";

function useKeyboardInset() {
  const [inset, setInset] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => {
      const next = Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop));
      setInset((prev) => (prev === next ? prev : next));
    };
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, []);
  return inset;
}

function TitleBar({ talk }: { talk: boolean }) {
  const face = useProjectFace();
  const title = face.label ?? "No project";
  const running = useWorkspace((s) => s.agentRunning);
  const staged = useWorkspace(
    (s) => pendingForRun(listPendingEdits(s.messages), undefined, s.activeCopyId).length,
  );
  const setHelpOpen = useIdeUi((s) => s.setHelpOpen);
  const setCommandOpen = useIdeUi((s) => s.setCommandOpen);
  const openSidebar = useOpenSidebar();
  const [mod, setMod] = useState("Ctrl");
  useEffect(() => setMod(modSymbol()), []);
  const modKey = mod === "⌘" ? "⌘" : "Ctrl+";
  const status = running ? "Composer running" : staged > 0 ? `${staged} staged` : null;

  return (
    <div className="ide-title">
      <div className="flex min-w-0 items-center gap-2">
        {openSidebar && (
          <button
            type="button"
            onClick={openSidebar}
            className="grid size-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-elevated hover:text-fg pointer-coarse:size-11 md:hidden"
            aria-label="Open the menu"
          >
            <Menu className="size-4" aria-hidden />
          </button>
        )}
        <span className="min-w-0 truncate text-[12px] font-medium text-muted">{title}</span>
        {status && (
          <span
            className={cn(
              "hidden shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs md:inline-flex",
              running ? "bg-elevated text-fg" : "bg-ok/10 text-ok",
            )}
          >
            <span
              className={cn("size-1.5 rounded-full", running ? "animate-pulse bg-accent" : "bg-ok")}
            />
            {status}
          </span>
        )}
        <div className="md:hidden">
          <PreviewToggle />
        </div>
      </div>
      <button
        type="button"
        onClick={() => setCommandOpen(true)}
        className="hidden h-7 min-w-0 items-center gap-2 rounded-lg border border-border bg-bg px-3 text-[12px] text-subtle transition-colors hover:border-subtle/60 hover:text-muted md:flex"
        // Named by its own words ("Search files", or the project), which is what a voice-control user says; the title says what it opens.
        title="Go to file"
        aria-keyshortcuts={modKey === "⌘" ? "Meta+P" : "Control+P"}
      >
        <Search className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">Search {face.label ?? "files"}</span>
        <kbd className="shrink-0 font-mono text-xs text-subtle">{modKey}P</kbd>
      </button>
      <div className="flex items-center justify-end gap-1">
        <SummonButton />
        {!talk && (
          <div className="hidden items-center gap-1 md:flex">
            <PanelToggles mod={modKey} />
            <LayoutMenu />
          </div>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="size-7 text-subtle"
          aria-label="How this editor works"
          title={`Shortcuts (${modKey}/)`}
          onClick={() => setHelpOpen(true)}
        >
          <Keyboard className="size-4" strokeWidth={1.6} />
        </Button>
      </div>
    </div>
  );
}

const WORKSPACE_SIZES = { files: 18, editor: 54, agent: 28 } as const;
const WORKSPACE_ORDER = ["files", "editor", "agent"] as const;
/** Fold the empty start's file tree once. A later open, in this page, is left alone. */
let foldedFreshTree = false;

export function IdeShell({
  talk = false,
  openRepo = null,
}: {
  talk?: boolean;
  openRepo?: string | null;
}) {
  useSummonBridge();
  const navigate = useNavigate();
  const face = useProjectFace();
  const sidebarOpen = useIdeUi((s) => s.sidebarOpen);
  const chatOpen = useIdeUi((s) => s.chatOpen);
  const mobilePane = useIdeUi((s) => s.mobilePane);
  const toggleSidebar = useIdeUi((s) => s.toggleSidebar);
  const toggleChat = useIdeUi((s) => s.toggleChat);
  const setCommandOpen = useIdeUi((s) => s.setCommandOpen);
  const setHelpOpen = useIdeUi((s) => s.setHelpOpen);
  const setInlineOpen = useIdeUi((s) => s.setInlineOpen);
  const setMobilePane = useIdeUi((s) => s.setMobilePane);
  const swap = useIdeUi((s) => s.swapSides);
  const workspace = usePanelLayout("workspace", WORKSPACE_SIZES);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const [layoutReady, setLayoutReady] = useState(false);
  const desktopMq = useIsDesktop();
  const keyboardInset = useKeyboardInset();
  const { user, account } = useAccount();
  useSignedOutWork(user?.id ?? null);
  const desktop = layoutReady && desktopMq;
  const captureCount = useIdeUi((s) => s.captures.length);
  const composerUnread = useIdeUi((s) => s.composerUnread);
  const agentRunning = useWorkspace((s) => s.agentRunning);
  const composerAlert =
    useWorkspace((s) => s.messages.some((m) => m.awaitingBuild)) ||
    captureCount > 0 ||
    agentRunning ||
    composerUnread;
  const stagedForPill = useWorkspace(
    (s) => pendingForRun(listPendingEdits(s.messages), undefined, s.activeCopyId).length,
  );
  const previewOpen = useIdeUi((s) => s.designOpen);
  const runningRef = useRef(false);

  // Chat opened this thread. Leave Composer open, so going back to the files does not hide it.
  useEffect(() => {
    if (!talk || useIdeUi.getState().chatOpen) return;
    useIdeUi.setState({ chatOpen: true });
  }, [talk]);

  useLayoutEffect(() => {
    hydrateAppearance();
    hydrateProjectOnce();
    const fresh = projectFaceNow().fresh;
    // The sample tree stays folded until there is a project. One shot, so opening it by hand sticks.
    if (fresh && !foldedFreshTree) {
      foldedFreshTree = true;
      useIdeUi.setState({ sidebarOpen: false, treeAwaitsProject: true });
    }
    // A phone shows one pane. An empty thread, including a first visit, is Composer.
    if (window.matchMedia("(max-width: 767px)").matches) {
      if (fresh || useWorkspace.getState().messages.length === 0)
        useIdeUi.getState().setMobilePane("agent");
    }
    setLayoutReady(true);
  }, []);

  // An answer that a reload or a closed tab cut off says so, instead of staying empty.
  useEffect(() => {
    const follow = () => followAnswers(useWorkspace.getState().messages);
    follow();
    return useWorkspace.subscribe((now, was) => {
      if (now.messages !== was.messages) follow();
    });
  }, []);

  useEffect(() => {
    if (face.fresh || !useIdeUi.getState().treeAwaitsProject) return;
    // The empty start folded the tree before this project arrived. Open it,
    // unless Try the demo or the person already did.
    useIdeUi.setState({ sidebarOpen: true, treeAwaitsProject: false });
  }, [face.fresh]);

  useEffect(() => {
    const was = runningRef.current;
    runningRef.current = agentRunning;
    if (was && !agentRunning) {
      const ui = useIdeUi.getState();
      if (ui.mobilePane !== "agent" || !ui.chatOpen) ui.setComposerUnread(true);
    }
  }, [agentRunning]);

  useEffect(() => {
    void getAiStatus()
      .then((s) => {
        setAiAvailable(s.available);
        noteAnswers({ aiMode: s.mode });
      })
      .catch(() => setAiAvailable(false))
      .finally(() => useIdeUi.setState({ aiModeKnown: true }));
  }, []);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("aperture-debug") === "1") {
        useIdeUi.setState({ debug: true });
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        if (document.querySelector(".cm-panel.cm-search")) return;
        const ui = useIdeUi.getState();
        if (ui.commandOpen) {
          ui.setCommandOpen(false);
          return;
        }
        if (ui.inlineOpen) {
          ui.setInlineOpen(false);
          return;
        }
        if (ui.helpOpen) {
          ui.setHelpOpen(false);
          return;
        }
        if (ui.newFileOpen) {
          ui.setNewFileOpen(false);
          return;
        }
        if (ui.renamePath) {
          ui.setRenamePath(null);
          return;
        }
        if (ui.githubOpen) {
          ui.setGithubOpen(false);
          return;
        }
        if (ui.historyOpen) {
          ui.setHistoryOpen(false);
          return;
        }
        if (ui.boardOpen) {
          ui.setBoardOpen(false);
          return;
        }
        if (ui.designOpen) {
          ui.setDesignOpen(false);
        }
        return;
      }
      if (e.key === "F8") {
        const open = useIdeUi.getState();
        if (
          open.commandOpen ||
          open.helpOpen ||
          open.githubOpen ||
          open.sendOpen ||
          open.historyOpen ||
          open.boardOpen
        )
          return;
        e.preventDefault();
        jumpReview(e.shiftKey ? -1 : 1, e.altKey);
        return;
      }
      if (!isModEvent(e)) return;
      const key = e.key.toLowerCase();
      if (key === "f" && e.shiftKey) {
        e.preventDefault();
        useIdeUi.getState().openSearch();
      } else if (key === "m" && e.shiftKey) {
        e.preventDefault();
        useIdeUi.getState().openProblems();
      } else if (key === "p") {
        e.preventDefault();
        setCommandOpen(true);
      } else if (key === "k") {
        e.preventDefault();
        setInlineOpen(true);
      } else if (key === "i") {
        e.preventDefault();
        useIdeUi.setState({ chatOpen: true, mobilePane: "agent" });
        requestAnimationFrame(() => composerRef.current?.focus());
      } else if (key === "b" && e.shiftKey) {
        // Ctrl/⌘+J is your bot's, on every page (`summon.tsx`).
        e.preventDefault();
        const ui = useIdeUi.getState();
        ui.setBoardOpen(!ui.boardOpen);
      } else if (key === "b") {
        e.preventDefault();
        toggleSidebar();
      } else if (key === "l") {
        e.preventDefault();
        toggleChat();
      } else if (key === "/") {
        e.preventDefault();
        setHelpOpen(true);
      } else if (key === "s") {
        e.preventDefault();
        void saveWorkspaceNow().then((kept) => {
          if (kept) toast.success("Saved", { id: "workspace-saved" });
        });
        const saved = useWorkspace.getState().activePath;
        void runSaveHooks(saved);
        if (saved) useWorkspace.getState().markSaved([saved]);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setCommandOpen, setHelpOpen, setInlineOpen, toggleChat, toggleSidebar]);

  const workspaceRef = useRef<HTMLElement>(null);
  const pill =
    !talk &&
    layoutReady &&
    !desktopMq &&
    mobilePane === "editor" &&
    (stagedForPill > 0 || previewOpen);
  usePillRoom(workspaceRef, pill);

  const aiReplay = useIdeUi((s) => s.aiReplay);
  const aiLabel = aiReplay
    ? "Replay model"
    : !user
      ? "Sign in"
      : account
        ? modelCaption(account)
        : aiAvailable === false
          ? "AI offline"
          : "grok-4.5";

  return (
    <div className="relative min-h-0 w-full flex-1">
      <div className="absolute inset-0 bg-bg text-fg">
        <div className="ide-shell">
          <TitleBar talk={talk} />

          <main
            className="ide-workspace"
            data-pane={talk ? "agent" : mobilePane}
            data-files={talk ? "off" : sidebarOpen ? "on" : "off"}
            data-agent={talk || chatOpen ? "on" : "off"}
            data-talk={talk ? "on" : "off"}
            ref={workspaceRef}
            data-pill={pill ? "on" : "off"}
            style={!desktop && keyboardInset ? { paddingBottom: keyboardInset } : undefined}
          >
            {/* The page's one heading, for screen readers: the title bar already shows the project. */}
            <h1 className="sr-only">{face.label ?? "No project"} in the Aperture editor</h1>
            {/* Mounted in the browser only, once the saved layout is known: the
              panel library can't reorder panels as they first mount, so they
              start in the saved order at the saved sizes. Nothing in them works
              before hydration anyway. Swaps from the Layout menu reorder in
              place, which keeps every panel's state (Composer's draft too). */}
            {!layoutReady ? (
              // The server sends this. A slow phone shows it until the editor's code is there.
              <div className="grid h-full min-h-0 place-items-center bg-bg">
                <p role="status" className="shown-late text-sm text-muted">
                  Opening the editor…
                </p>
              </div>
            ) : (
              <Group
                orientation="horizontal"
                className="h-full min-h-0 min-w-0"
                groupRef={workspace.groupRef}
                defaultLayout={workspace.defaultLayout}
                onLayoutChanged={workspace.onLayoutChanged}
                resizeTargetMinimumSize={RESIZE_TARGET}
              >
                {(swap ? [...WORKSPACE_ORDER].reverse() : WORKSPACE_ORDER).flatMap(
                  (id, i, order) => {
                    const panel =
                      id === "files" ? (
                        <Panel
                          key="files"
                          id="files"
                          defaultSize={workspace.size("files")}
                          minSize="12%"
                          maxSize="35%"
                          className="min-h-0 overflow-hidden"
                        >
                          <PanelBoundary name="Files" className="h-full min-h-0 py-0">
                            <FileTree />
                          </PanelBoundary>
                        </Panel>
                      ) : id === "agent" ? (
                        <Panel
                          key="agent"
                          id="agent"
                          defaultSize={workspace.size("agent")}
                          minSize="20%"
                          maxSize="45%"
                          className="min-h-0 overflow-hidden"
                        >
                          <PanelBoundary name="Composer" className="h-full min-h-0 py-0">
                            <AgentPanel composerRef={composerRef} />
                          </PanelBoundary>
                        </Panel>
                      ) : (
                        <Panel
                          key="editor"
                          id="editor"
                          defaultSize={workspace.size("editor")}
                          minSize="30%"
                          className="min-h-0 overflow-hidden"
                        >
                          <PanelBoundary name="Code" className="h-full min-h-0 py-0">
                            <EditorColumn desktop={desktop} />
                          </PanelBoundary>
                        </Panel>
                      );
                    if (i === order.length - 1) return [panel];
                    // Each sidebar's separator is named after it, so hiding the
                    // sidebar hides its line too, whichever side it is on.
                    const side = id === "editor" ? order[i + 1] : id;
                    return [
                      panel,
                      <Separator
                        key={`sep-${side}`}
                        id={`sep-${side}`}
                        className="ide-sep-x"
                        aria-label={side === "files" ? "Width of the files" : "Width of Composer"}
                      />,
                    ];
                  },
                )}
              </Group>
            )}
            <nav className="ide-dock grid-cols-3 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)]">
              {(
                [
                  ["files", FolderTree, "Files"],
                  ["editor", Code2, "Code"],
                  ["agent", Sparkles, "Composer"],
                ] as const
              ).map(([id, Icon, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    if (talk && id !== "agent") {
                      setMobilePane(id);
                      void navigate({ to: "/app", search: {} });
                      return;
                    }
                    setMobilePane(id);
                  }}
                  className={cn(
                    "relative flex h-14 flex-col items-center justify-center gap-0.5 text-[12px]",
                    (talk ? "agent" : mobilePane) === id ? "text-fg" : "text-subtle",
                  )}
                >
                  {mobilePane === id && (
                    <span className="absolute top-0 h-0.5 w-10 rounded-full bg-accent" />
                  )}
                  <span className="relative">
                    <Icon className="size-5" />
                    {id === "agent" &&
                      composerAlert &&
                      (talk ? "agent" : mobilePane) !== "agent" && (
                        <span className="absolute -right-1 -top-0.5 size-1.5 rounded-full bg-accent" />
                      )}
                  </span>
                  {label}
                </button>
              ))}
            </nav>
          </main>

          <StatusBar aiLabel={aiLabel} />
        </div>
        <OpenProjectHost openRepo={openRepo} />
        <CommandPalette />
        <InlineEdit />
        <NewFileDialog />
        <RenameFileDialog />
        <HelpDialog />
        <HistoryDialog />
        <GithubSend />
        <AgentBoard />
      </div>
    </div>
  );
}
