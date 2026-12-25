import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  Bot,
  Code2,
  ShieldCheck,
  Info,
  LogIn,
  Menu,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  Settings,
  SquarePen,
  type LucideIcon,
} from "lucide-react";
import { ApertureMark } from "@/components/ide/logo";
import { MascotAvatar } from "@/components/bot/mascot";
import { useMyBot } from "@/components/bot/use-my-bot";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteNav, ThemeToggle } from "@/components/site/site-nav";
import { authEnabled } from "@/lib/auth/client";
import { UserButton } from "@/lib/auth/gates";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import type { ChatMeta } from "@/lib/bot/my-bot";
import { cn } from "@/lib/utils";
import { pulseLine, type NeedRow } from "@/lib/bot/board";
import { usePulse } from "@/lib/bot/pulse-store";
import { useBotsPulse } from "@/components/bot/use-bots-pulse";
import { DrawerContext } from "./sidebar-context";
import { useModal } from "@/components/ui/use-modal";
import { RulePull } from "@/components/bot/bot-rules";
import { boardRuns } from "@/lib/workspace/board";
import { appliesAlone } from "@/lib/workspace/copies";
import { pressedAgain } from "@/lib/workspace/pressed-again";
import { useWorkspace } from "@/lib/workspace/store";
import { useProjectFace } from "@/lib/workspace/use-project-face";
import { chatTarget, isProjectTalk } from "@/lib/workspace/project";
import { useIdeUi } from "@/lib/ui-store";

/** Whether the sidebar is folded to its icons, remembered in this browser. */
const FOLD_KEY = "aperture-sidebar-folded";
/** Chats the sidebar lists outside the chat page, after the pinned ones. */
const RECENT = 12;
/** Set when a Needs you row should open that bot's tasks. BotTeam reads it once. */
const OPEN_REPO = "aperture-bot-open-repo";

type NavItem = { to: "/app" | "/check" | "/bot" | "/chat"; label: string; icon: LucideIcon };
// Checks first, as the site says: the editor that checks agent changes, then a pull request's check,
// then the bots. Chat is last. With a GitHub project open it is that project's thread, not a second chat.
const NAV: NavItem[] = [
  { to: "/app", label: "Editor", icon: Code2 },
  { to: "/check", label: "Check a PR", icon: ShieldCheck },
  { to: "/bot", label: "Bots", icon: Bot },
  { to: "/chat", label: "Chat", icon: MessageCircle },
];

/**
 * The app's frame when signed in, as Grok's: a sidebar down the left with a
 * new chat, the places to go, your chats, and your account at the foot, and
 * the page beside it. On a phone the sidebar slides in from the left. On a
 * computer it folds to a rail of icons.
 *
 * `section`: what the sidebar lists in the middle; your chats when left out.
 * `onNewChat`: what New chat does; going to a new chat when left out.
 * `bar`: the phone's top bar with the menu button; a page with its own header
 * opens the sidebar itself (`useOpenSidebar`).
 * `scroll`: the page scrolls in the frame; off for a page that scrolls its own parts.
 */
export function AppShell({
  children,
  section,
  onNewChat,
  bar = true,
  scroll = true,
  landmark = true,
}: {
  children: ReactNode;
  section?: ReactNode;
  onNewChat?: () => void;
  bar?: boolean;
  scroll?: boolean;
  /** The page's own `<main>` is inside: the frame's part is a plain box, so there is one. */
  landmark?: boolean;
}) {
  const [folded, setFolded] = useState(false);
  const [drawer, setDrawer] = useState(false);
  // The dot on Bots: what the team is up to, read every few minutes from any page.
  useBotsPulse(true);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const search = useRouterState({ select: (s) => s.location.searchStr });
  const face = useProjectFace();
  // Where the page was when it arrived: the fold is decided once, and a later move leaves it alone.
  const arrivedAt = useRef(path);

  useEffect(() => {
    let stored = false;
    try {
      stored = window.localStorage.getItem(FOLD_KEY) === "1";
    } catch {
      // Storage blocked: open.
    }
    // The editor on a cramped screen (a small laptop, a phone on its side) starts folded: open,
    // the sidebar leaves Composer too narrow for its controls. Not saved; the button still opens it.
    const cramped = window.innerWidth < 1024 || window.innerHeight < 500;
    setFolded(stored || (arrivedAt.current === "/app" && cramped));
  }, []);
  // Somewhere else: the phone's sidebar gets out of the way.
  useEffect(() => setDrawer(false), [path, search]);
  // The phone's menu is a modal: focus goes in, stays in, leaves on Escape, and comes back to the menu button.
  const menu = useModal<HTMLElement>(() => setDrawer(false));
  const applyRunId = useIdeUi((s) => s.applyRunId);
  const checksReady = useIdeUi(
    (s) => s.checkHint?.state === "clear" && s.checkHint.settled !== false,
  );
  // A Needs you row that said Apply waits here until the checks for that run are clear.
  useEffect(() => {
    if (applyRunId && checksReady) applyRun(applyRunId);
  }, [applyRunId, checksReady]);

  const fold = (next: boolean) => {
    setFolded(next);
    try {
      window.localStorage.setItem(FOLD_KEY, next ? "1" : "0");
    } catch {
      // Storage blocked: for this page.
    }
  };

  return (
    <DrawerContext.Provider value={() => setDrawer(true)}>
      {/* The window's height and no more, whatever is inside. A taller page scrolls as a whole, and
          the editor or the chat slides out of the window with its bars. */}
      <div className="relative flex h-dvh overflow-clip bg-bg text-fg">
        <aside
          className={cn(
            "hidden shrink-0 flex-col border-r border-border bg-surface overflow-y-auto transition-[width] duration-200 md:flex",
            folded ? "w-14" : "w-64",
          )}
          aria-label="Aperture"
        >
          <Sidebar
            path={path}
            folded={folded}
            onFold={() => fold(!folded)}
            section={section}
            onNewChat={onNewChat}
            projectLabel={face.label}
            projectTalk={chatTarget(face) === "project"}
          />
        </aside>
        {drawer && (
          <div className="fixed inset-0 z-50 md:hidden">
            <button
              type="button"
              tabIndex={-1}
              className="absolute inset-0 bg-bg/70"
              onClick={() => setDrawer(false)}
              aria-label="Close the menu"
            />
            <aside
              ref={menu.ref}
              {...menu.dialogProps}
              aria-label="Menu"
              className="bubble-rise relative flex h-full w-[min(18rem,85vw)] flex-col overflow-y-auto border-r border-border bg-surface shadow-2xl outline-none"
            >
              <Sidebar
                path={path}
                folded={false}
                section={section}
                onNewChat={
                  onNewChat
                    ? () => {
                        setDrawer(false);
                        onNewChat();
                      }
                    : undefined
                }
                projectLabel={face.label}
                projectTalk={chatTarget(face) === "project"}
              />
            </aside>
          </div>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          {bar && (
            <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-2 md:hidden">
              <button
                type="button"
                onClick={() => setDrawer(true)}
                className="grid size-10 place-items-center rounded-lg text-muted hover:bg-elevated hover:text-fg"
                aria-label="Open the menu"
              >
                <Menu className="size-5" />
              </button>
              {/* With no project open this is the Aperture brand, which goes home; a project's name still opens the editor. */}
              {face.label ? (
                <Link
                  to="/app"
                  search={{}}
                  className="flex min-h-10 min-w-0 items-center gap-2 text-sm font-medium"
                >
                  <ApertureMark className="size-4 shrink-0" />
                  <span className="truncate">{face.label}</span>
                </Link>
              ) : (
                <Link
                  to="/"
                  className="flex min-h-10 min-w-0 items-center gap-2 text-sm font-medium"
                >
                  <ApertureMark className="size-4 shrink-0" />
                  <span className="truncate">Aperture</span>
                </Link>
              )}
              <NewChat onNewChat={onNewChat} className="ml-auto size-10" icon />
            </div>
          )}
          {landmark ? (
            <main
              id="main"
              className={cn(
                "min-h-0 flex-1",
                scroll ? "relative overflow-y-auto" : "flex flex-col",
              )}
            >
              {children}
            </main>
          ) : (
            <div
              className={cn(
                "min-h-0 flex-1",
                scroll ? "relative overflow-y-auto" : "flex flex-col",
              )}
            >
              {children}
            </div>
          )}
        </div>
      </div>
    </DrawerContext.Provider>
  );
}

/** New chat: the page's own, or a fresh one on the chat page. */
function NewChat({
  onNewChat,
  className,
  icon = false,
  folded = false,
  plain = false,
}: {
  onNewChat?: () => void;
  className?: string;
  icon?: boolean;
  folded?: boolean;
  /** A row like the places above it, not the sidebar's lead button. */
  plain?: boolean;
}) {
  const look = icon
    ? "grid place-items-center rounded-lg text-muted hover:bg-elevated hover:text-fg"
    : plain
      ? cn(
          "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-muted transition-colors hover:bg-elevated hover:text-fg",
          folded && "justify-center px-0",
        )
      : cn(
          "flex h-10 items-center gap-2.5 rounded-xl border border-border bg-elevated px-3 text-sm font-medium hover:border-fg/30",
          folded && "justify-center px-0",
        );
  const inner = (
    <>
      <SquarePen className="size-4 shrink-0" aria-hidden />
      {!icon && !folded && <span>New chat</span>}
    </>
  );
  return onNewChat ? (
    <button
      type="button"
      onClick={onNewChat}
      className={cn(look, className)}
      aria-label="New chat"
      title="New chat"
    >
      {inner}
    </button>
  ) : (
    <Link
      to="/chat"
      search={{}}
      className={cn(look, className)}
      aria-label="New chat"
      title="New chat"
    >
      {inner}
    </Link>
  );
}

function Sidebar({
  path,
  folded,
  onFold,
  section,
  onNewChat,
  projectLabel,
  projectTalk,
}: {
  path: string;
  folded: boolean;
  onFold?: () => void;
  section?: ReactNode;
  onNewChat?: () => void;
  projectLabel: string | null;
  /** Chat opens this project's thread, the same one as Composer. */
  projectTalk: boolean;
}) {
  const item =
    "flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors hover:bg-elevated hover:text-fg";
  const pulse = usePulse((s) => s.pulse);
  const pulseText = pulse ? pulseLine(pulse) : null;
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  const onProjectThread = path === "/app" && isProjectTalk(searchStr);
  return (
    <>
      <div
        className={cn(
          "flex shrink-0 items-center gap-2 px-3",
          folded ? "h-14 justify-center px-0" : "min-h-14 py-2",
        )}
      >
        {!folded && (
          <div className="min-w-0 flex-1">
            <Link
              to="/"
              className="flex min-h-6 min-w-0 items-center gap-2 text-sm font-medium tracking-tight"
            >
              <ApertureMark className="size-4 shrink-0" />
              Aperture
            </Link>
            {projectLabel && (
              <Link
                to="/app"
                search={{}}
                className="mt-0.5 flex min-h-6 items-center truncate pl-6 text-xs text-muted hover:text-fg"
                title={projectLabel}
              >
                {projectLabel}
              </Link>
            )}
          </div>
        )}
        {onFold && (
          <button
            type="button"
            onClick={onFold}
            className={cn(
              "grid size-8 place-items-center rounded-lg text-subtle hover:bg-elevated hover:text-fg",
              !folded && "ml-auto",
            )}
            aria-label={folded ? "Open the sidebar" : "Fold the sidebar"}
            title={folded ? "Open the sidebar" : "Fold the sidebar"}
          >
            {folded ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
          </button>
        )}
      </div>
      <div className={cn("shrink-0 space-y-1 px-2", folded && "px-1.5")}>
        {/* The places lead, checks first; New chat is a row under them, not the sidebar's headline. */}
        <nav aria-label="Places" className="space-y-0.5">
          {NAV.map(({ to, label, icon: Icon }) => {
            const on =
              to === "/chat"
                ? path === "/chat" || path.startsWith("/chat/") || onProjectThread
                : to === "/bot"
                  ? path === "/bot" || path.startsWith("/bot/")
                  : to === "/app"
                    ? (path === to || path.startsWith(`${to}/`)) && !onProjectThread
                    : path === to || path.startsWith(`${to}/`);
            const named =
              to === "/bot" && pulseText
                ? `${label}: ${pulseText}`
                : folded && to === "/app" && projectLabel
                  ? `Editor, ${projectLabel}`
                  : folded
                    ? label
                    : undefined;
            const titled =
              to === "/bot" && pulseText
                ? `${label}: ${pulseText}`
                : folded && to === "/app" && projectLabel
                  ? projectLabel
                  : folded
                    ? label
                    : undefined;
            const className = cn(
              item,
              folded && "justify-center px-0",
              on ? "bg-elevated font-medium text-fg" : "text-muted",
            );
            const body = (
              <>
                <span className="relative">
                  <Icon className="size-4 shrink-0" aria-hidden />
                  {/* Bots: amber when something needs you, a pulsing blue while one works. */}
                  {to === "/bot" && pulse && (pulse.needs > 0 || pulse.working > 0) && (
                    <span
                      className={cn(
                        "absolute -top-1 -right-1 size-2 rounded-full ring-2 ring-surface",
                        pulse.needs > 0 ? "bg-warn" : "animate-pulse bg-accent",
                      )}
                      aria-hidden
                    />
                  )}
                </span>
                {!folded && label}
                {!folded && to === "/bot" && pulse && pulse.needs > 0 && (
                  <span className="ml-auto rounded-full bg-warn/15 px-1.5 text-xs font-medium text-warn tabular-nums">
                    {pulse.needs}
                  </span>
                )}
              </>
            );
            if (to === "/chat" && projectTalk) {
              return (
                <Link
                  key={to}
                  to="/app"
                  search={{ talk: true }}
                  className={className}
                  aria-current={on ? "page" : undefined}
                  aria-label={named}
                  title={titled}
                >
                  {body}
                </Link>
              );
            }
            if (to === "/app") {
              return (
                <Link
                  key={to}
                  to="/app"
                  search={{}}
                  className={className}
                  aria-current={on ? "page" : undefined}
                  aria-label={named}
                  title={titled}
                >
                  {body}
                </Link>
              );
            }
            return (
              <Link
                key={to}
                to={to}
                className={className}
                aria-current={on ? "page" : undefined}
                aria-label={named}
                title={titled}
              >
                {body}
              </Link>
            );
          })}
        </nav>
        <NewChat onNewChat={onNewChat} folded={folded} plain className="w-full" />
      </div>
      <NeedsYou folded={folded} />
      <div className="mt-3 flex min-h-32 flex-1 flex-col overflow-hidden border-t border-border">
        {!folded && (section ?? <RecentChats />)}
      </div>
      {/* One row at the foot, as the chat apps keep it: Settings stays in sight (and lit on its
          page); About and the theme are icons; the account menu is the avatar. */}
      <div
        className={cn(
          "flex shrink-0 items-center gap-1 border-t border-border p-2",
          folded && "flex-col gap-1.5 px-1.5",
        )}
      >
        <Link
          to="/settings"
          search={{ tab: "models" }}
          className={cn(
            item,
            folded ? "w-full justify-center px-0" : "min-w-0 flex-1",
            path === "/settings" ? "bg-elevated font-medium text-fg" : "text-muted",
          )}
          aria-current={path === "/settings" ? "page" : undefined}
          aria-label={folded ? "Settings" : undefined}
          title={folded ? "Settings" : undefined}
        >
          <Settings className="size-4 shrink-0" aria-hidden />
          {!folded && "Settings"}
        </Link>
        {!folded && (
          <>
            <Link
              to="/"
              className="grid size-8 shrink-0 place-items-center rounded-lg text-subtle hover:bg-elevated hover:text-fg"
              aria-label="About Aperture"
              title="About Aperture"
            >
              <Info className="size-4" aria-hidden />
            </Link>
            <ThemeToggle icon />
          </>
        )}
        <div className={cn("shrink-0", !folded && "pl-1")}>
          <SidebarAccount folded={folded} />
        </div>
      </div>
    </>
  );
}

/**
 * Who is here, at the sidebar's foot: the account menu once signed in, Sign in
 * before. The editor is open to a visitor with no account, so the sidebar must
 * not read as one that is signed in, and must say where to sign in.
 */
function SidebarAccount({ folded }: { folded: boolean }) {
  const { user, isPending } = useCurrentUserState();
  // Open, the avatar ends the foot's row, so its menu opens from its right edge.
  if (user) return <UserButton compact menu={folded ? "above" : "above-end"} />;
  if (isPending || !authEnabled) return <div className="size-7" aria-hidden />;
  return (
    <Link
      to="/login"
      search={{ next: "/app" }}
      // The words or the icon, not both: with both, the row was wider than the sidebar.
      className={cn(
        "flex h-8 items-center rounded-lg px-2 text-sm whitespace-nowrap hover:bg-elevated hover:text-fg",
        folded ? "text-muted" : "font-medium text-fg",
      )}
      aria-label={folded ? "Sign in" : undefined}
      title={folded ? "Sign in" : undefined}
    >
      {folded ? <LogIn className="size-4 shrink-0" aria-hidden /> : "Sign in"}
    </Link>
  );
}

/** Editor runs under Review, plus pull requests waiting and refused bot runs. */
function NeedsYou({ folded }: { folded: boolean }) {
  const remote = usePulse((s) => s.rows);
  const messages = useWorkspace((s) => s.messages);
  useEffect(() => {
    useWorkspace.getState().hydrate();
  }, []);
  const editor: NeedRow[] = boardRuns(messages, null)
    .filter((run) => run.stage === "review")
    .slice(0, 4)
    .map((run) => {
      const short = run.title.length > 48 ? `${run.title.slice(0, 47)}…` : run.title;
      // Applying is the next move, unless that does more than the row can say: then the click only opens the run.
      const apply = appliesAlone(useWorkspace.getState(), run.copyId);
      return {
        id: `run:${run.id}`,
        title: run.title,
        line: apply ? `Apply ${short}` : run.status,
        href: "/app",
        runId: run.id,
        move: apply ? ("apply" as const) : ("open" as const),
      };
    });
  const rows = [...editor, ...remote].slice(0, 8);
  if (rows.length === 0) return null;
  if (folded) {
    return (
      <Link
        to="/bot"
        className="mx-auto mt-2 grid size-9 place-items-center rounded-lg text-sm font-medium text-warn hover:bg-elevated"
        aria-label={`Needs you, ${rows.length}`}
        title={`Needs you, ${rows.length}`}
      >
        {rows.length}
      </Link>
    );
  }
  return (
    <div className="mt-3 min-h-0 px-2">
      <p className="px-2.5 pb-1 text-xs font-medium tracking-[0.12em] text-subtle uppercase">
        Needs you
      </p>
      <ul className="max-h-40 space-y-0.5 overflow-y-auto">
        {rows.map((row) => (
          <li key={row.id}>
            <NeedLink row={row} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Applies the run a row named once its checks are clear, and only if that is all Apply does by then. */
function applyRun(id: string) {
  const ui = useIdeUi.getState();
  const ws = useWorkspace.getState();
  const run = boardRuns(ws.messages, null).find((item) => item.id === id);
  if (run?.stage !== "review" || !appliesAlone(ws, run.copyId)) {
    ui.setApplyRunId(null);
    return;
  }
  ws.setActiveCopy(run.copyId);
  const clear = ui.checkHint?.state === "clear" && ui.checkHint.settled !== false;
  const applied = clear && ws.applyAllPending();
  ui.setApplyRunId(applied ? null : id);
  if (applied) ui.setBoardOpen(false);
}

/** Opens the run or the bot the row names. A page link is not the thing. */
function openNeed(row: NeedRow) {
  if (row.repo) {
    try {
      sessionStorage.setItem(OPEN_REPO, row.repo);
    } catch {
      // Private windows: the Bot page opens on the last bot instead.
    }
    window.dispatchEvent(new CustomEvent("aperture-bot-open", { detail: row.repo }));
  }
  if (!row.runId || (row.move === "apply" && pressedAgain())) return;
  const ws = useWorkspace.getState();
  if (ws.messages.length === 0) ws.hydrate();
  const run = boardRuns(useWorkspace.getState().messages, null).find(
    (item) => item.id === row.runId,
  );
  if (!run) return;
  ws.setActiveCopy(run.copyId);
  const first = run.files.find((file) => file.status === "pending");
  if (first) ws.openFile(first.path);
  useIdeUi.getState().setBoardFocusId(run.id);
  useIdeUi.getState().setBoardOpen(true);
  useIdeUi.setState({ chatOpen: true });
  if (row.move === "apply") applyRun(run.id);
}

function NeedLink({ row }: { row: NeedRow }) {
  const to = row.href === "/bot" ? "/bot" : "/app";
  const label = (
    <>
      <span className="block truncate text-sm text-fg">{row.title}</span>
      <span className="block truncate text-xs text-muted">{row.line}</span>
    </>
  );
  return (
    <div className="rounded-lg px-2.5 py-1 hover:bg-elevated">
      {to === "/bot" ? (
        <Link
          to="/bot"
          search={row.repo ? { repo: row.repo } : {}}
          className="block"
          onClick={() => openNeed(row)}
        >
          {label}
        </Link>
      ) : (
        <Link to="/app" search={{}} className="block" onClick={() => openNeed(row)}>
          {label}
        </Link>
      )}
      {row.github && (
        <a
          href={row.github}
          target="_blank"
          rel="noreferrer"
          className="mt-0.5 block truncate text-xs text-subtle hover:text-fg"
        >
          On GitHub
        </a>
      )}
      {row.repo && row.action && row.initiator && (
        <RulePull repo={row.repo} action={row.action} initiator={row.initiator} />
      )}
    </div>
  );
}

/** Your chats, outside the chat page: the pinned ones, then the newest, to open. */
function RecentChats() {
  const my = useMyBot();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const pinned = my.chats.filter((c) => c.pinned);
  const recent = my.chats.filter((c) => !c.pinned).slice(0, RECENT);
  const row = (c: ChatMeta) => (
    <li key={c.id}>
      <Link
        to="/chat"
        search={{ c: c.id }}
        className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-sm text-muted hover:bg-elevated hover:text-fg"
        title={c.title}
      >
        {c.pinned && <Pin className="size-3 shrink-0 fill-current text-accent" aria-hidden />}
        <span className="truncate">{c.title}</span>
      </Link>
    </li>
  );
  const label = "px-2.5 pt-3 pb-1 text-xs font-medium tracking-[0.12em] text-subtle uppercase";
  return (
    <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label="Your chats">
      {my.bot && path !== "/chat" && (
        <Link
          to="/chat"
          className="mt-2 flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-elevated"
        >
          <MascotAvatar mascot={my.bot.mascot} size={24} label="" />
          <span className="truncate text-sm font-medium">{my.bot.name}</span>
        </Link>
      )}
      {pinned.length > 0 && (
        <>
          <p className={label}>Pinned</p>
          <ul>{pinned.map(row)}</ul>
        </>
      )}
      {recent.length > 0 && (
        <>
          <p className={label}>Recent</p>
          <ul>{recent.map(row)}</ul>
        </>
      )}
      {my.loaded && my.chats.length === 0 && (
        <p className="px-2.5 py-3 text-xs text-pretty text-subtle">
          Your chats show here once you have asked something.
        </p>
      )}
    </nav>
  );
}

/**
 * A page of the app, which has its own `<main>`: in the sidebar frame once
 * signed in, and on the site, with its bar and footer, before. While sign-in
 * settles, the page alone.
 */
export function PageFrame({ children }: { children: ReactNode }) {
  const { user, isPending } = useCurrentUserState();
  if (user) return <AppShell landmark={false}>{children}</AppShell>;
  if (isPending) return <div className="min-h-dvh bg-bg text-fg">{children}</div>;
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav />
      {children}
      <SiteFooter />
    </div>
  );
}
