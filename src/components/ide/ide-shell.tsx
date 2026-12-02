import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Code2, FolderTree, Keyboard, LogOut, Menu, Search, Settings, Sparkles } from "lucide-react";
import { Group, Panel, Separator } from "react-resizable-panels";
import { ApertureMark } from "./logo";
import { FileTree } from "./file-tree";
import { EditorColumn } from "./editor-column";
import { StatusBar } from "./status-bar";
import { AgentPanel } from "./agent-panel";
import { CommandPalette } from "./command-palette";
import { InlineEdit } from "./inline-edit";
import { HelpDialog, NewFileDialog, RenameFileDialog } from "./overlays";
import { HistoryDialog } from "./history-dialog";
import { AgentBoard } from "./agent-board";
import { runSaveHooks } from "./save-hooks";
import { OpenProjectHost } from "./open-project";
import { useSummonBridge } from "./summon-bridge";
import { SummonButton } from "@/components/bot/summon";
import { useOpenSidebar } from "@/components/app/sidebar-context";
import { PreviewToggle } from "./tab-bar";
import { LayoutMenu, PanelToggles } from "./layout-controls";
import { AuthSlot } from "@/components/site/auth-slot";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { PanelBoundary } from "@/components/ui/panel-boundary";
import { getAiStatus } from "@/lib/agent/api";
import { authEnabled, signOut } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useAccount, modelCaption } from "@/lib/billing/use-account";
import { listPendingEdits } from "@/lib/workspace/edits";
import { pendingForRun } from "@/lib/workspace/copies";
import { jumpReview } from "@/lib/editor/review-jump";
import { useIdeUi, hydrateAppearance } from "@/lib/ui-store";
import { RESIZE_TARGET, usePanelLayout } from "@/lib/use-panel-layout";
import { cn, isModEvent, modSymbol } from "@/lib/utils";
import { useWorkspace } from "@/lib/workspace/store";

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

function useIsDesktop() {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia("(min-width: 768px)");
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    () => window.matchMedia("(min-width: 768px)").matches,
    () => true,
  );
}

function MobileAccount() {
  // Server-rendered: the hydrated state, or the server's "Sign in" and the browser's
  // signed-in menu differ on first render (a hydration mismatch). As AuthSlot does.
  const { user, isPending } = useCurrentUserState();
  const setHelpOpen = useIdeUi((s) => s.setHelpOpen);
  const [open, setOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointer(e: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("mousedown", onPointer);
    return () => window.removeEventListener("mousedown", onPointer);
  }, [open]);

  if (isPending) return <div className="size-8 animate-pulse rounded-full bg-elevated" aria-hidden />;

  if (!user) {
    return (
      <Link
        to="/login"
        search={{ next: "/app" }}
        className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-8 px-2.5 text-xs")}
      >
        Sign in
      </Link>
    );
  }

  const label = user.displayName ?? user.primaryEmail ?? "Account";

  return (
    <div ref={rootRef} className="relative">
      <button
      type="button"
      aria-label="Account"
      aria-expanded={open}
      className="rounded-full pointer-coarse:grid pointer-coarse:size-11 pointer-coarse:place-items-center"
      onClick={() => setOpen((v) => !v)}
    >
        {user.profileImageUrl ? (
          <img src={user.profileImageUrl} alt="" className="size-8 rounded-full object-cover" />
        ) : (
          <span className="grid size-8 place-items-center rounded-full bg-elevated text-xs font-medium">{label.charAt(0)}</span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-10 z-40 w-56 overflow-hidden rounded-lg border border-border bg-elevated py-1 shadow-[var(--shadow-float)]">
          <p className="truncate px-3 py-2 text-sm font-medium text-fg">{label}</p>
          <Link
            to="/settings"
            search={{ tab: "models" }}
            className="flex h-11 items-center gap-2 px-3 text-sm text-fg hover:bg-bg"
            onClick={() => setOpen(false)}
          >
            <Settings className="size-4 text-subtle" />
            Settings
          </Link>
          <button
            type="button"
            className="flex h-11 w-full items-center gap-2 px-3 text-left text-sm text-fg hover:bg-bg"
            onClick={() => {
              setOpen(false);
              setHelpOpen(true);
            }}
          >
            <Keyboard className="size-4 text-subtle" />
            How this works
          </button>
          {authEnabled && (
            <button
              type="button"
              disabled={signingOut}
              className="flex h-11 w-full items-center gap-2 px-3 text-left text-sm text-fg hover:bg-bg disabled:opacity-50"
              onClick={() => {
                setSigningOut(true);
                void signOut().catch(() => setSigningOut(false));
              }}
            >
              <LogOut className="size-4 text-subtle" />
              {signingOut ? "Signing out…" : "Sign out"}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function TitleBar() {
  const name = useWorkspace((s) => s.name);
  const running = useWorkspace((s) => s.agentRunning);
  const staged = useWorkspace((s) => pendingForRun(listPendingEdits(s.messages), undefined, s.activeCopyId).length);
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
        <Link to="/" className="grid size-6 shrink-0 place-items-center text-fg pointer-coarse:size-11" aria-label="Aperture home">
          <ApertureMark className="size-3.5" />
        </Link>
        <span className="hidden min-w-0 truncate text-[12px] font-medium text-muted md:block">{name}</span>
        {status && (
          <span
            className={cn(
              "hidden shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] md:inline-flex",
              running ? "bg-accent/10 text-accent" : "bg-ok/10 text-ok",
            )}
          >
            <span className={cn("size-1.5 rounded-full", running ? "animate-pulse bg-accent" : "bg-ok")} />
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
        className="hidden h-6 min-w-0 items-center gap-2 rounded-md border border-border bg-bg px-2.5 text-[12px] text-subtle transition-colors hover:border-subtle/60 hover:text-muted md:flex"
        // Named by its own words ("Search harbor-api"), which is what a voice-control user says; the title says what it opens.
        title="Go to file"
        aria-keyshortcuts={modKey === "⌘" ? "Meta+P" : "Control+P"}
      >
        <Search className="size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1 truncate text-left">Search {name}</span>
        <kbd className="shrink-0 font-mono text-[10px] text-subtle">{modKey}P</kbd>
      </button>
      <div className="flex items-center justify-end gap-1">
        <SummonButton />
        <div className="hidden items-center gap-1 md:flex">
          <PanelToggles mod={modKey} />
          <LayoutMenu />
          <span className="mx-1 h-4 w-px bg-border" aria-hidden="true" />
          <Link
            to="/settings"
            search={{ tab: "models" }}
            aria-label="Model settings"
            title="Settings"
            className="grid size-7 place-items-center rounded-md text-subtle hover:bg-elevated hover:text-fg"
          >
            <Settings className="size-4" strokeWidth={1.6} />
          </Link>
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
          <AuthSlot compact />
        </div>
        <div className="md:hidden">
          <MobileAccount />
        </div>
      </div>
    </div>
  );
}

const WORKSPACE_SIZES = { files: 18, editor: 54, agent: 28 } as const;
const WORKSPACE_ORDER = ["files", "editor", "agent"] as const;

export function IdeShell() {
  useSummonBridge();
  const workspaceName = useWorkspace((s) => s.name);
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
  const desktop = layoutReady && desktopMq;
  const captureCount = useIdeUi((s) => s.captures.length);
  const composerUnread = useIdeUi((s) => s.composerUnread);
  const agentRunning = useWorkspace((s) => s.agentRunning);
  const composerAlert =
    useWorkspace((s) => s.messages.some((m) => m.awaitingBuild)) || captureCount > 0 || agentRunning || composerUnread;
  const runningRef = useRef(false);

  useLayoutEffect(() => {
    hydrateAppearance();
    // A phone shows one pane. With nothing in the thread yet, that pane is Composer and its demo
    // tasks: a first visit should see where to start, not a file it did not open.
    if (window.matchMedia("(max-width: 767px)").matches && useWorkspace.getState().messages.length === 0) {
      useIdeUi.getState().setMobilePane("agent");
    }
    setLayoutReady(true);
  }, []);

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
        useIdeUi.setState({ aiReplay: s.replay });
      })
      .catch(() => setAiAvailable(false));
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
        if (open.commandOpen || open.helpOpen || open.githubOpen || open.historyOpen || open.boardOpen) return;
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
        toast.success("Saved", { id: "workspace-saved" });
        const saved = useWorkspace.getState().activePath;
        void runSaveHooks(saved);
        if (saved) useWorkspace.getState().markSaved([saved]);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setCommandOpen, setHelpOpen, setInlineOpen, toggleChat, toggleSidebar]);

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
        <TitleBar />

        <main
          className="ide-workspace"
          data-pane={mobilePane}
          data-files={sidebarOpen ? "on" : "off"}
          data-agent={chatOpen ? "on" : "off"}
          style={!desktop && keyboardInset ? { paddingBottom: keyboardInset } : undefined}
        >
          {/* The page's one heading, for screen readers: the title bar already shows the project. */}
          <h1 className="sr-only">{workspaceName} in the Aperture editor</h1>
          {/* Mounted in the browser only, once the saved layout is known: the
              panel library can't reorder panels as they first mount, so they
              start in the saved order at the saved sizes. Nothing in them works
              before hydration anyway. Swaps from the Layout menu reorder in
              place, which keeps every panel's state (Composer's draft too). */}
          {!layoutReady ? (
            <div className="h-full min-h-0 bg-bg" />
          ) : (
          <Group
            orientation="horizontal"
            className="h-full min-h-0 min-w-0"
            groupRef={workspace.groupRef}
            defaultLayout={workspace.defaultLayout}
            onLayoutChanged={workspace.onLayoutChanged}
            resizeTargetMinimumSize={RESIZE_TARGET}
          >
            {(swap ? [...WORKSPACE_ORDER].reverse() : WORKSPACE_ORDER).flatMap((id, i, order) => {
              const panel =
                id === "files" ? (
                  <Panel key="files" id="files" defaultSize={workspace.size("files")} minSize="12%" maxSize="35%" className="min-h-0 overflow-hidden">
                    <PanelBoundary name="Files" className="h-full min-h-0 py-0">
                      <FileTree />
                    </PanelBoundary>
                  </Panel>
                ) : id === "agent" ? (
                  <Panel key="agent" id="agent" defaultSize={workspace.size("agent")} minSize="20%" maxSize="45%" className="min-h-0 overflow-hidden">
                    <PanelBoundary name="Composer" className="h-full min-h-0 py-0">
                      <AgentPanel composerRef={composerRef} />
                    </PanelBoundary>
                  </Panel>
                ) : (
                  <Panel key="editor" id="editor" defaultSize={workspace.size("editor")} minSize="30%" className="min-h-0 overflow-hidden">
                    <PanelBoundary name="Code" className="h-full min-h-0 py-0">
                      <EditorColumn desktop={desktop} />
                    </PanelBoundary>
                  </Panel>
                );
              if (i === order.length - 1) return [panel];
              // Each sidebar's separator is named after it, so hiding the
              // sidebar hides its line too, whichever side it is on.
              const side = id === "editor" ? order[i + 1] : id;
              return [panel, <Separator key={`sep-${side}`} id={`sep-${side}`} className="ide-sep-x" />];
            })}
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
                onClick={() => setMobilePane(id)}
                className={cn(
                  "relative flex h-14 flex-col items-center justify-center gap-0.5 text-[12px]",
                  mobilePane === id ? "text-fg" : "text-subtle",
                )}
              >
                {mobilePane === id && <span className="absolute top-0 h-0.5 w-10 rounded-full bg-accent" />}
                <span className="relative">
                  <Icon className="size-5" />
                  {id === "agent" && composerAlert && mobilePane !== "agent" && (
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
      <OpenProjectHost />
      <CommandPalette />
      <InlineEdit />
      <NewFileDialog />
      <RenameFileDialog />
      <HelpDialog />
      <HistoryDialog />
      <AgentBoard />
      </div>
    </div>
  );
}
