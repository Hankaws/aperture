import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Activity,
  ArrowLeft,
  ArrowUpRight,
  KeyRound,
  Lightbulb,
  ListTodo,
  Lock,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  Star,
  UserRound,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PanelBoundary } from "@/components/ui/panel-boundary";
import { listGithubRepos, type GithubRepoSummary } from "@/lib/github/api";
import { GithubAccountCard } from "@/components/site/github-account";
import { chatKey, clearSavedChat, lastLineOf, loadChat, type Entry } from "@/lib/bot/chat-saved";
import {
  MASCOT_COLORS,
  mascotFor,
  suggestName,
  type Mascot,
  type MascotMood,
} from "@/lib/bot/mascot";
import { activityFrom, statusOf, type BotStatus } from "@/lib/bot/activity";
import { listBots, saveBotChat } from "@/lib/bot/team.api";
import { needRows, pulseOf } from "@/lib/bot/board";
import { usePulse } from "@/lib/bot/pulse-store";
import { BotDashboard } from "./bot-dashboard";
import { modelChoices, type ModelChoice } from "@/lib/bot/team-models";
import { getAccount } from "@/lib/billing/api";
import { copyDraft, type BotProfile } from "@/lib/bot/team";
import { cn } from "@/lib/utils";
import { ActivityPanel } from "./activity-feed";
import { AutomationPanel } from "./automation-panel";
import { AskCard, SetupCard, TaskList } from "./bot-console";
import { BotChat } from "./bot-chat";
import { BotAvatar } from "./bot-avatar";
import { announceBubble } from "@/lib/bot/bubbles";
import { FocusCard, NewBot, ProfilePanel } from "./bot-profile";
import { IdentityCard } from "./identity-card";
import { IdeasPanel } from "./ideas-panel";
import { useDismissedIdeas } from "./use-dismissed-ideas";
import { JobsCard } from "./jobs-card";
import { LearnedPanel } from "./learned-panel";
import { SkillsPanel } from "./skills-panel";
import { MascotAvatar } from "./mascot";
import { NextUpPanel } from "./next-up";
import { ModelPicker } from "./model-picker";
import { BotRules } from "./bot-rules";
import { useRepoBot } from "./use-repo-bot";
import { useLocalBot } from "./use-my-bot";
import { useTeamActivity } from "./use-team-activity";
import { Skeleton } from "@/components/ui/skeleton";

const SELECTED_KEY = "aperture-bot-selected";
/** Set by a Needs you row so this page opens that bot's tasks. */
const OPEN_REPO = "aperture-bot-open-repo";

function readOpenRepo(): string {
  try {
    const repo = window.sessionStorage.getItem(OPEN_REPO) ?? "";
    if (repo) window.sessionStorage.removeItem(OPEN_REPO);
    return repo;
  } catch {
    return "";
  }
}

function readSelected(): string {
  try {
    return window.localStorage.getItem(SELECTED_KEY) ?? "";
  } catch {
    return "";
  }
}

function keepSelected(id: string) {
  try {
    window.localStorage.setItem(SELECTED_KEY, id);
  } catch {
    // Private windows: the choice is just not kept.
  }
}

type View =
  | { kind: "bot"; id: string }
  | { kind: "activity" }
  | { kind: "ideas" }
  | { kind: "automation" }
  | { kind: "next" }
  /** `from`: a copy of that bot (`copyDraft`). */
  | { kind: "new"; from?: string };
type Panel = "profile" | "tasks" | "setup";

const PANEL_CARD = "rounded-2xl border border-border bg-surface";

const TONE: Record<BotStatus["tone"], string> = {
  accent: "text-accent",
  ok: "text-ok",
  danger: "text-danger",
  warn: "text-warn",
  muted: "text-muted",
};

/**
 * The person's team of bots, as a messaging app: the roster on the left, the
 * chosen bot's conversation in the middle, its profile, tasks and setup in a
 * panel. On a phone the roster and a conversation take turns.
 */
export function BotTeam({ repo: askedRepo }: { repo?: string }) {
  const [repos, setRepos] = useState<GithubRepoSummary[] | null>(null);
  const [bots, setBots] = useState<BotProfile[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [load, setLoad] = useState(0);
  const [view, setView] = useState<View>({ kind: "new" });
  const [mobileMain, setMobileMain] = useState(false);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [query, setQuery] = useState("");
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<ModelChoice[]>([]);
  /** The person's own bot (`my-bot.ts`), at the top of the roster: a way to the Chat page. */
  const myBot = useLocalBot();
  const repoKey = useMemo(
    () => [...new Set((bots ?? []).map((b) => b.repo))].slice(0, 15).join(","),
    [bots],
  );
  const team = useTeamActivity(repoKey);
  // What they are up to feeds the dot on the sidebar's Bots, on every page.
  useEffect(() => {
    if (team.loaded)
      usePulse
        .getState()
        .set(pulseOf(team.items, team.pulls, team.now), needRows(team.items, team.pulls, team.now));
  }, [team.loaded, team.items, team.pulls, team.now]);
  const [dismissed, setDismissed] = useDismissedIdeas();
  const waiting = useMemo(() => {
    const hidden = new Set(dismissed);
    return team.ideas.filter((i) => !hidden.has(i.id) && !i.dismissed).length;
  }, [team.ideas, dismissed]);

  useEffect(() => {
    let cancel = false;
    setError(null);
    void Promise.all([
      listGithubRepos({ data: {} }),
      listBots(),
      // Without the account, the picker just offers the default.
      getAccount().catch(() => null),
    ])
      .then(([listed, team, account]) => {
        if (cancel) return;
        setChoices(account ? modelChoices(account) : [{ id: "", label: "Default" }]);
        if (!listed.ok) {
          setError(listed.error);
          return;
        }
        setRepos(listed.repos);
        setBots(team);
        // No bot yet: a phone opens on the form for the first one, with the list a tap back.
        if (team.length === 0) setMobileMain(true);
        setPreviews(
          Object.fromEntries(
            team.map((b) => [b.id, b.lastLine || lastLineOf(loadChat(chatKey(b)))]),
          ),
        );
        const kept = readSelected();
        const asked = readOpenRepo();
        const named = asked ? team.find((b) => b.repo === asked) : undefined;
        const first = team.find((b) => b.id === kept) ?? team[0];
        if (named) {
          setView({ kind: "bot", id: named.id });
          setPanel("tasks");
          setMobileMain(true);
          keepSelected(named.id);
        } else {
          // With a main bot, the page opens on its plan unless a bot was open last.
          setView(
            team.some((b) => b.main) && (kept === "next" || !team.some((b) => b.id === kept))
              ? { kind: "next" }
              : first
                ? { kind: "bot", id: first.id }
                : { kind: "new" },
          );
        }
      })
      .catch((err) => !cancel && setError(err instanceof Error ? err.message : "Could not load."));
    return () => {
      cancel = true;
    };
  }, [load]);

  useEffect(() => {
    if (!bots || !askedRepo) return;
    const bot = bots.find((item) => item.repo === askedRepo);
    if (!bot) return;
    setView({ kind: "bot", id: bot.id });
    setPanel("tasks");
    setMobileMain(true);
    keepSelected(bot.id);
  }, [askedRepo, bots]);

  const open = useCallback((next: View) => {
    setView(next);
    setMobileMain(true);
    if (next.kind === "bot") keepSelected(next.id);
    // Next up is remembered too, so the page opens on it again.
    if (next.kind === "next") keepSelected("next");
    if (next.kind !== "bot") setPanel(null);
  }, []);

  useEffect(() => {
    if (!bots) return;
    const onOpen = (event: Event) => {
      const repo = (event as CustomEvent<string>).detail;
      const bot = bots.find((item) => item.repo === repo);
      if (!bot) return;
      try {
        sessionStorage.removeItem(OPEN_REPO);
      } catch {
        // Already read, or storage is blocked.
      }
      open({ kind: "bot", id: bot.id });
      setPanel("tasks");
    };
    window.addEventListener("aperture-bot-open", onOpen);
    return () => window.removeEventListener("aperture-bot-open", onOpen);
  }, [bots, open]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (bots ?? []).filter(
      (b) => !q || b.name.toLowerCase().includes(q) || b.repo.toLowerCase().includes(q),
    );
  }, [bots, query]);

  const copying =
    view.kind === "new" && view.from ? bots?.find((b) => b.id === view.from) : undefined;
  const start = useMemo(() => {
    if (copying)
      return copyDraft(
        copying,
        bots ?? [],
        (repos ?? []).map((r) => r.fullName),
      );
    const taken = (bots ?? []).map((b) => b.name);
    const name = suggestName(taken, taken.length);
    const used = new Set((bots ?? []).map((b) => b.repo));
    const repo =
      (repos ?? []).find((r) => !used.has(r.fullName))?.fullName ?? repos?.[0]?.fullName ?? "";
    return { name, repo, mascot: mascotFor(`${name}:${repo}`) as Mascot, personality: "" };
  }, [bots, repos, copying]);

  if (error) {
    const rejected = error === "GitHub rejected that token.";
    return (
      <div className="space-y-4">
        <p
          role="alert"
          className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger"
        >
          {rejected ? "GitHub rejected the token on this account. Connect another way." : error}
        </p>
        {rejected ? (
          <GithubAccountCard reconnect onConnected={() => setLoad((n) => n + 1)} />
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={() => setLoad((n) => n + 1)}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  if (!repos || !bots)
    return <Skeleton className="h-[36rem] rounded-2xl" aria-label="Loading your bots" />;
  if (repos.length === 0)
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted">
          This token cannot see any repository. Connect with GitHub, or paste one that has repo
          access.
        </p>
        <GithubAccountCard reconnect onConnected={() => setLoad((n) => n + 1)} />
      </div>
    );

  const current = view.kind === "bot" ? bots.find((b) => b.id === view.id) : undefined;
  const showMain = mobileMain;
  const back = (
    <button
      type="button"
      onClick={() => setMobileMain(false)}
      aria-label="Back to your bots"
      className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-elevated hover:text-fg lg:hidden"
    >
      <ArrowLeft className="size-5" />
    </button>
  );

  const saved = (next: BotProfile[]) => setBots(next);

  return (
    <div className="space-y-4">
      <BotDashboard
        bots={bots}
        items={team.items}
        pulls={team.pulls}
        now={team.now}
        loaded={team.loaded}
        onOpen={(id) => {
          open({ kind: "bot", id });
          document
            .getElementById("bot-workspace")
            ?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
      />
      <div
        id="bot-workspace"
        className="relative flex h-[calc(100dvh-9rem)] min-h-[32rem] sm:h-[calc(100dvh-12rem)] sm:min-h-[36rem] overflow-hidden rounded-2xl border border-border bg-surface"
      >
        <aside
          className={cn(
            "w-full flex-col border-border lg:flex lg:w-72 lg:shrink-0 lg:border-r",
            showMain ? "hidden" : "flex",
          )}
          aria-label="Your bots"
        >
          <div className="flex items-center justify-between gap-2 px-4 pt-3">
            <h2 className="text-sm font-medium">Your bots</h2>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => open({ kind: "new" })}
              aria-label="New bot"
              title="New bot"
              className="rounded-full"
            >
              <Plus className="size-5" />
            </Button>
          </div>
          <div className="relative px-3 pt-1">
            <Search className="pointer-events-none absolute top-1/2 left-6 mt-0.5 size-4 -translate-y-1/2 text-subtle" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              aria-label="Search your bots"
              className="h-9 pl-9"
            />
          </div>
          <ul className="mt-2 min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
            {!query.trim() && (
              <li>
                {/* The person's own bot lives on the Chat page: its one home, with all its chats. */}
                <Link
                  to="/chat"
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-elevated"
                >
                  <span className="grid size-11 shrink-0 place-items-center">
                    {myBot ? (
                      <MascotAvatar mascot={myBot.mascot} size={40} label="" />
                    ) : (
                      <BotAvatar size="md" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1 text-sm font-medium">
                      {myBot?.name ?? "Your own bot"}
                      <Lock className="size-3.5 shrink-0 text-subtle" aria-hidden />
                    </span>
                    <span className="block truncate text-sm text-muted">
                      Ask anything, on the Chat page
                    </span>
                  </span>
                  <ArrowUpRight className="size-4 shrink-0 text-subtle" aria-hidden />
                </Link>
              </li>
            )}
            {shown.map((bot) => {
              const selected = view.kind === "bot" && view.id === bot.id;
              const status = statusOf(team.items, bot.repo, team.now);
              // News that is still news comes before the last thing said.
              const news = status && status.mood !== "idle" ? status : null;
              return (
                <li key={bot.id}>
                  <button
                    type="button"
                    onClick={() => open({ kind: "bot", id: bot.id })}
                    aria-current={selected || undefined}
                    className={cn(
                      "flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition-colors hover:bg-elevated",
                      selected && "bg-elevated",
                    )}
                  >
                    <MascotAvatar mascot={bot.mascot} mood={status?.mood ?? "idle"} size={44} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1 text-sm font-medium">
                          <span className="truncate">{bot.name}</span>
                          {bot.main && (
                            <Star
                              className="size-3.5 shrink-0 fill-current text-warn"
                              aria-label="Main bot"
                            />
                          )}
                        </span>
                        <span className="max-w-[45%] shrink-0 truncate font-mono text-xs text-subtle">
                          {bot.repo.split("/")[1]}
                        </span>
                      </span>
                      <span
                        className={cn(
                          "block truncate text-sm",
                          news ? TONE[news.tone] : "text-muted",
                        )}
                      >
                        {news?.line || previews[bot.id] || status?.line || "Say hello"}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
            {bots.length > 0 && shown.length === 0 && (
              <li className="px-3 py-4 text-sm text-muted">No bot matches.</li>
            )}
          </ul>
          <div className="space-y-0.5 border-t border-border p-2">
            {bots.length > 0 && (
              <button
                type="button"
                onClick={() => open({ kind: "next" })}
                aria-current={view.kind === "next" || undefined}
                className={cn(
                  "flex h-10 w-full items-center gap-3 rounded-full px-3 text-sm text-muted hover:bg-elevated hover:text-fg",
                  view.kind === "next" && "bg-elevated text-fg",
                )}
              >
                <Star className="size-4" />
                Next up
              </button>
            )}
            <button
              type="button"
              onClick={() => open({ kind: "activity" })}
              aria-current={view.kind === "activity" || undefined}
              className={cn(
                "flex h-10 w-full items-center gap-3 rounded-full px-3 text-sm text-muted hover:bg-elevated hover:text-fg",
                view.kind === "activity" && "bg-elevated text-fg",
              )}
            >
              <Activity className="size-4" />
              Activity
            </button>
            <button
              type="button"
              onClick={() => open({ kind: "ideas" })}
              aria-current={view.kind === "ideas" || undefined}
              className={cn(
                "flex h-10 w-full items-center gap-3 rounded-full px-3 text-sm text-muted hover:bg-elevated hover:text-fg",
                view.kind === "ideas" && "bg-elevated text-fg",
              )}
            >
              <Lightbulb className="size-4" />
              Ideas
              {waiting > 0 && (
                <span
                  className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-fg"
                  aria-label={`${waiting} waiting`}
                >
                  {waiting}
                </span>
              )}
            </button>
            {bots.length > 0 && (
              <button
                type="button"
                onClick={() => open({ kind: "automation" })}
                aria-current={view.kind === "automation" || undefined}
                className={cn(
                  "flex h-10 w-full items-center gap-3 rounded-full px-3 text-sm text-muted hover:bg-elevated hover:text-fg",
                  view.kind === "automation" && "bg-elevated text-fg",
                )}
              >
                <Zap className="size-4" />
                Automation
              </button>
            )}
            <Link
              to="/settings"
              search={{ tab: "models" }}
              className="flex h-10 w-full items-center gap-3 rounded-full px-3 text-sm text-muted hover:bg-elevated hover:text-fg"
            >
              <KeyRound className="size-4" />
              Model keys
            </Link>
          </div>
        </aside>

        {/* A part of the page, whose own <main> is around it (`routes/bot.tsx`). */}
        <section
          className={cn("min-w-0 flex-1 flex-col", showMain ? "flex" : "hidden lg:flex")}
          aria-label={
            current
              ? current.name
              : view.kind === "activity"
                ? "Activity"
                : view.kind === "ideas"
                  ? "Ideas"
                  : view.kind === "automation"
                    ? "Automation"
                    : view.kind === "next"
                      ? "Next up"
                      : "New bot"
          }
        >
          {view.kind === "next" ? (
            <>
              <div className="flex min-h-14 items-center gap-2 border-b border-border px-3 lg:hidden">
                {back}
                <span className="text-sm font-medium">Next up</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
                <PanelBoundary name="Next up" className={PANEL_CARD}>
                  <NextUpPanel
                    bots={bots}
                    ideas={team.ideas}
                    pulls={team.pulls}
                    taste={team.taste}
                    loaded={team.loaded}
                    now={team.now}
                    busy={team.busy}
                    error={team.error}
                    dismissed={dismissed}
                    onDismissed={setDismissed}
                    onRefresh={() => void team.reload()}
                    onSent={() => void team.reload()}
                    onPickMain={(id) => {
                      open({ kind: "bot", id });
                      setPanel("profile");
                    }}
                  />
                </PanelBoundary>
              </div>
            </>
          ) : view.kind === "automation" ? (
            <>
              <div className="flex min-h-14 items-center gap-2 border-b border-border px-3 lg:hidden">
                {back}
                <span className="text-sm font-medium">Automation</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
                <PanelBoundary name="Automation" className={PANEL_CARD}>
                  <AutomationPanel bots={bots} />
                </PanelBoundary>
                <PanelBoundary name="What your bots learned" className={cn(PANEL_CARD, "mt-4")}>
                  <LearnedPanel
                    taste={team.taste}
                    learned={team.learned}
                    loaded={team.loaded}
                    now={team.now}
                    busy={team.busy}
                    error={team.error}
                    dismissed={dismissed}
                    onDismissed={setDismissed}
                    onRefresh={() => void team.reload()}
                    repos={bots.map((b) => b.repo)}
                  />
                </PanelBoundary>
                <PanelBoundary name="Skills" className={cn(PANEL_CARD, "mt-4")}>
                  <SkillsPanel repos={bots.map((b) => b.repo)} now={team.now} />
                </PanelBoundary>
              </div>
            </>
          ) : view.kind === "ideas" ? (
            <>
              <div className="flex min-h-14 items-center gap-2 border-b border-border px-3 lg:hidden">
                {back}
                <span className="text-sm font-medium">Ideas</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
                <PanelBoundary name="The ideas inbox" className={PANEL_CARD}>
                  <IdeasPanel
                    ideas={team.loaded ? team.ideas : null}
                    now={team.now}
                    busy={team.busy}
                    error={team.error}
                    dismissed={dismissed}
                    onDismissed={setDismissed}
                    onRefresh={() => void team.reload()}
                    onSent={() => void team.reload()}
                  />
                </PanelBoundary>
              </div>
            </>
          ) : view.kind === "activity" ? (
            <>
              <div className="flex min-h-14 items-center gap-2 border-b border-border px-3 lg:hidden">
                {back}
                <span className="text-sm font-medium">Activity</span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
                <PanelBoundary name="The activity feed" className={PANEL_CARD}>
                  <ActivityPanel
                    feed={team.loaded ? team.items : null}
                    week={team.week}
                    now={team.now}
                    busy={team.busy}
                    error={team.error}
                    onRefresh={() => void team.reload()}
                    note="What your bots did on their repositories."
                  />
                </PanelBoundary>
              </div>
            </>
          ) : current ? (
            <BotRoom
              key={current.id}
              bot={current}
              repos={repos}
              choices={choices}
              back={back}
              panel={panel}
              setPanel={setPanel}
              onSaved={saved}
              onDeleted={(next) => {
                setBots(next);
                setPanel(null);
                setMobileMain(false);
                setView(next[0] ? { kind: "bot", id: next[0].id } : { kind: "new" });
              }}
              onCopy={() => open({ kind: "new", from: current.id })}
              onChat={(entries) =>
                setPreviews((p) => ({ ...p, [current.id]: lastLineOf(entries) }))
              }
            />
          ) : (
            <>
              <div className="flex min-h-14 items-center gap-2 border-b border-border px-3 lg:hidden">
                {back}
                <span className="text-sm font-medium">
                  {copying ? `A copy of ${copying.name}` : "New bot"}
                </span>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                <NewBot
                  key={`${copying?.id ?? ""}:${start.name}:${start.repo}`}
                  repos={repos}
                  first={bots.length === 0}
                  start={start}
                  copyOf={copying?.name}
                  onCreated={(bot, next) => {
                    setBots(next);
                    // Its chat bubble pops up in the corner, to talk to it from any page.
                    announceBubble(bot);
                    open({ kind: "bot", id: bot.id });
                  }}
                />
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

const TABS: Array<{ id: Panel; label: string }> = [
  { id: "profile", label: "Profile" },
  { id: "tasks", label: "Tasks" },
  { id: "setup", label: "Setup" },
];

function BotRoom({
  bot,
  repos,
  choices,
  back,
  panel,
  setPanel,
  onSaved,
  onDeleted,
  onCopy,
  onChat,
}: {
  bot: BotProfile;
  repos: GithubRepoSummary[];
  choices: ModelChoice[];
  back: React.ReactNode;
  panel: Panel | null;
  setPanel: (panel: Panel | null) => void;
  onSaved: (bots: BotProfile[]) => void;
  onDeleted: (bots: BotProfile[]) => void;
  /** Starts a new bot from this one. */
  onCopy: () => void;
  onChat: (entries: Entry[]) => void;
}) {
  const r = useRepoBot(bot.repo);
  const working = (r.tasks ?? []).filter((t) => t.state === "working" || t.state === "waiting");
  const news = statusOf(activityFrom(bot.repo, r.tasks ?? []), bot.repo, r.now);
  const mood: MascotMood = news?.mood ?? "idle";
  const notReady =
    r.setup !== null &&
    (!r.setup.workflow || r.setup.secret === false || r.setup.pullsAllowed === false);
  const status = r.setupError
    ? "Cannot read this repository"
    : !r.setup
      ? bot.repo
      : working.length > 1
        ? `Working on ${working.length} tasks`
        : news && news.mood !== "idle"
          ? news.line
          : notReady
            ? "Not set up on GitHub yet"
            : bot.repo;
  const statusTone =
    working.length > 1
      ? TONE.accent
      : news && news.mood !== "idle"
        ? TONE[news.tone]
        : notReady
          ? "text-warn"
          : "text-subtle";

  const lead = (
    <>
      {back}
      <button
        type="button"
        onClick={() => setPanel(panel === "profile" ? null : "profile")}
        className="flex min-w-0 items-center gap-2.5 rounded-lg py-1 pr-2 text-left hover:bg-elevated/60"
        aria-pressed={panel === "profile"}
        title={`${bot.name}'s profile`}
      >
        <MascotAvatar mascot={bot.mascot} mood={mood} size={34} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{bot.name}</span>
          <span className={cn("block truncate text-xs", statusTone)}>{status}</span>
        </span>
      </button>
    </>
  );

  const toggle = (next: Panel) => setPanel(panel === next ? null : next);
  const actions = (
    <>
      <ModelPicker bot={bot} choices={choices} onSaved={onSaved} className="mr-1 hidden md:block" />
      <Button
        variant="ghost"
        size="sm"
        onClick={() => toggle("tasks")}
        aria-pressed={panel === "tasks"}
        title="Tasks"
      >
        <ListTodo className="size-4" />
        <span className="hidden sm:inline">Tasks</span>
        {working.length > 0 && (
          <span className="rounded-full bg-elevated px-1.5 text-xs text-fg">{working.length}</span>
        )}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => toggle("setup")}
        aria-pressed={panel === "setup"}
        title="Setup"
        className="relative"
      >
        <Settings2 className="size-4" />
        <span className="hidden sm:inline">Setup</span>
        {notReady && <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-warn" />}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        onClick={() => toggle("profile")}
        aria-pressed={panel === "profile"}
        title="Profile"
        className="hidden sm:inline-flex"
      >
        <UserRound className="size-4" />
      </Button>
    </>
  );

  return (
    <div className="relative flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        {r.setupError ? (
          <>
            <div className="flex min-h-14 items-center gap-2.5 border-b border-border px-3">
              {lead}
            </div>
            <p className="m-4 rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger">
              {r.setupError}
            </p>
          </>
        ) : r.setup ? (
          <PanelBoundary
            name="The chat"
            className="flex-1"
            reset={{
              label: "Clear the saved chat",
              run: () => {
                clearSavedChat(chatKey(bot));
                void saveBotChat({ data: { id: bot.id, entries: [] } }).catch(() => {});
              },
            }}
          >
            <BotChat
              bot={bot}
              setup={r.setup}
              tasks={r.tasks ?? []}
              now={r.now}
              mood={mood}
              lead={lead}
              actions={actions}
              notice={<BotRules repo={bot.repo} />}
              intro={bot.personality ? undefined : <FocusCard bot={bot} onSaved={onSaved} />}
              onSent={r.asked}
              onChange={onChat}
              onEditRule={() => setPanel("profile")}
            />
          </PanelBoundary>
        ) : (
          <>
            <div className="flex min-h-14 items-center gap-2.5 border-b border-border px-3">
              {lead}
            </div>
            <Skeleton className="m-4 flex-1 rounded-2xl" />
          </>
        )}
      </div>

      {panel && (
        <aside
          className="absolute inset-0 z-20 flex min-w-0 flex-col overflow-hidden bg-surface xl:static xl:inset-auto xl:z-auto xl:w-96 xl:max-w-[40%] xl:shrink xl:border-l xl:border-border"
          aria-label={`${bot.name}: ${panel}`}
        >
          <div className="flex min-h-14 min-w-0 items-center justify-between gap-2 border-b border-border px-3">
            <div className="flex min-w-0 gap-1 overflow-x-auto" role="tablist">
              {TABS.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={panel === tab.id}
                  onClick={() => setPanel(tab.id)}
                  className={cn(
                    "h-8 rounded-lg px-3 text-sm",
                    panel === tab.id ? "bg-elevated text-fg" : "text-muted hover:text-fg",
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <Button variant="ghost" size="icon" onClick={() => setPanel(null)} aria-label="Close">
              <X className="size-4" />
            </Button>
          </div>
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto overflow-x-hidden p-4">
            {panel === "profile" && (
              <PanelBoundary name="The profile" className={PANEL_CARD}>
                <ProfilePanel
                  key={bot.id}
                  bot={bot}
                  repos={repos}
                  choices={choices}
                  tasks={r.tasks}
                  pulls={r.pulls}
                  now={r.now}
                  onSaved={onSaved}
                  onDeleted={onDeleted}
                  onCopy={onCopy}
                />
              </PanelBoundary>
            )}
            {panel === "tasks" && (
              <PanelBoundary name="The task list" className={PANEL_CARD}>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm text-muted">
                    Tasks on <span className="font-mono text-xs">{bot.repo}</span>
                  </p>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void r.loadTasks(true)}
                    disabled={r.refreshing}
                    aria-label="Refresh tasks"
                  >
                    <RefreshCw className={cn("size-4", r.refreshing && "animate-spin")} />
                  </Button>
                </div>
                {r.tasksError && <p className="mt-3 text-sm text-danger">{r.tasksError}</p>}
                <div className="mt-3">
                  {r.tasks === null ? (
                    <Skeleton className="h-32 rounded-2xl" />
                  ) : (
                    <TaskList tasks={r.tasks} now={r.now} />
                  )}
                </div>
                {r.setup && (
                  <details className="mt-4 rounded-2xl border border-border bg-surface">
                    <summary className="cursor-pointer list-none px-4 py-3 text-sm text-muted hover:text-fg">
                      Write a task yourself
                    </summary>
                    <div className="border-t border-border">
                      <AskCard setup={r.setup} owner={r.owner} name={r.name} onAsked={r.asked} />
                    </div>
                  </details>
                )}
              </PanelBoundary>
            )}
            {panel === "setup" && (
              <PanelBoundary name="The bot's setup" className={PANEL_CARD}>
                {r.setup ? (
                  <div className="space-y-4">
                    <SetupCard
                      setup={r.setup}
                      owner={r.owner}
                      name={r.name}
                      onRecheck={r.loadSetup}
                    />
                    {r.setup.workflow && (
                      <JobsCard
                        key={JSON.stringify(r.setup.workflow.jobs)}
                        setup={r.setup}
                        owner={r.owner}
                        name={r.name}
                      />
                    )}
                    {r.setup.workflow && (
                      <IdentityCard
                        setup={r.setup}
                        owner={r.owner}
                        name={r.name}
                        mascot={bot.mascot}
                        botName={bot.name}
                      />
                    )}
                  </div>
                ) : (
                  <Skeleton className="h-32 rounded-2xl" />
                )}
              </PanelBoundary>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

const SAMPLE_TEAM: Array<{
  name: string;
  repo: string;
  mascot: Mascot;
  line: string;
  mood?: MascotMood;
}> = [
  {
    name: "Iris",
    repo: "acme/shop",
    mascot: { color: "teal", body: "iris", face: "wink" },
    line: "Working on #41",
    mood: "working",
  },
  {
    name: "Patch",
    repo: "acme/docs",
    mascot: { color: "amber", body: "squircle", face: "smile" },
    line: "Opened pull request #13",
  },
  {
    name: "Lumen",
    repo: "acme/api",
    mascot: { color: "violet", body: "lens", face: "happy" },
    line: "Main is green: 4 checks pass.",
  },
];

/** The team as a visitor sees it before signing in: a made-up example, marked as one. */
export function TeamPreview() {
  const iris = SAMPLE_TEAM[0]!;
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex items-center gap-2 border-b border-border px-4 py-2 text-xs text-subtle">
        <span className="rounded-full border border-border px-2 py-0.5 font-medium">Example</span>
        Your team: a bot per repository, each with its own face and way of working.
      </div>
      <div className="grid sm:grid-cols-[15rem_1fr]">
        <ul className="flex gap-1 overflow-x-auto border-b border-border p-2 sm:block sm:space-y-0.5 sm:border-r sm:border-b-0">
          {SAMPLE_TEAM.map((b, i) => (
            <li
              key={b.name}
              className={cn(
                "flex shrink-0 items-center gap-3 rounded-xl px-2.5 py-2",
                i === 0 && "bg-elevated",
              )}
            >
              <MascotAvatar mascot={b.mascot} mood={b.mood} size={40} />
              <span className="hidden min-w-0 sm:block">
                <span className="block truncate text-sm font-medium">{b.name}</span>
                <span className="block truncate text-xs text-muted">{b.line}</span>
              </span>
              <span className="text-sm font-medium sm:hidden">{b.name}</span>
            </li>
          ))}
        </ul>
        <div className="flex min-w-0 flex-col">
          <div className="flex items-center gap-2.5 border-b border-border px-4 py-2.5">
            <MascotAvatar mascot={iris.mascot} mood="working" size={32} />
            <span>
              <span className="block text-sm font-medium">{iris.name}</span>
              <span className="block text-xs text-accent">Working on a task</span>
            </span>
          </div>
          <div className="mx-auto w-full max-w-3xl space-y-4 px-4 py-5 text-sm">
            <p
              className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md px-4 py-2.5"
              style={{
                background: `color-mix(in srgb, ${MASCOT_COLORS.teal} 36%, var(--color-elevated))`,
              }}
            >
              What&apos;s broken right now?
            </p>
            <div className="flex gap-3">
              <MascotAvatar mascot={iris.mascot} size={28} className="mt-0.5" />
              <div className="min-w-0 space-y-3">
                <p className="text-pretty">
                  Main is red:{" "}
                  <code className="rounded bg-elevated px-1 font-mono text-xs">test</code> fails in
                  the cart test since abc1234. The total adds cents as floats, so 0.1 + 0.2 comes
                  out a cent off. I&apos;d fix it in{" "}
                  <span className="font-mono text-[0.92em] text-accent">src/cart.ts</span>.
                </p>
                <div className="rounded-xl border border-border bg-elevated p-3">
                  <p className="text-xs font-medium text-accent">
                    Task on #41 Cart total is off by a cent
                  </p>
                  <p className="mt-1.5 text-pretty">
                    Add up the cart in whole cents, and make the cart test expect $0.30.
                  </p>
                  <p className="mt-2 text-xs text-muted">
                    Sent. Iris is running Aperture Agent Check (round 1 of 2).
                  </p>
                </div>
              </div>
            </div>
          </div>
          <div className="mt-auto border-t border-border px-3 py-3">
            <div className="mx-auto w-full max-w-3xl">
              <p className="rounded-2xl border border-border bg-elevated px-4 py-2.5 text-sm text-subtle">
                Message Iris
              </p>
              <p className="mt-2 px-1 text-xs text-subtle">
                Enter sends. ⌘/Ctrl+L quotes a selection.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
