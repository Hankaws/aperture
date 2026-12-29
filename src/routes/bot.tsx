import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SitePage } from "@/components/site/site-page";
import { ArrowRight, Bot, PlugZap, ShieldCheck, type LucideIcon } from "lucide-react";
import { PageFrame } from "@/components/app/page-frame";
import { GithubAccountCard } from "@/components/site/github-account";
import { CopyBlock } from "@/components/site/copy-block";
import { AgentTokens } from "@/components/site/agent-tokens";
import { SampleFeed } from "@/components/bot/activity-feed";
import { AgentsGuide } from "@/components/bot/agents-guide";
import { CheckGuide } from "@/components/bot/check-guide";
import { CheckPull } from "@/components/bot/check-pull";
import { AgentScorecard } from "@/components/bot/agent-scorecard";
import { BotAvatar } from "@/components/bot/bot-avatar";
import { MeetSplash } from "@/components/bot/mascot";
import { BotTeam, TeamPreview } from "@/components/bot/bot-team";
import { MyBotCard } from "@/components/bot/my-bot-card";
import { TryTeamBot } from "@/components/bot/try-team-bot";
import { buttonVariants } from "@/components/ui/button-variants";
import { PanelBoundary } from "@/components/ui/panel-boundary";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { githubStatus, type GithubAccount } from "@/lib/github/api";
import { workflowFile } from "@/lib/bot/tasks";
import { cn } from "@/lib/utils";
import { Skeleton } from "@/components/ui/skeleton";

/** One page, three jobs: the bot team, Agent Check on pull requests, and agents that check themselves. */
type BotTab = "team" | "check" | "agents";

export const Route = createFileRoute("/bot")({
  validateSearch: (s: Record<string, unknown>): { tab?: "check" | "agents"; repo?: string } => {
    const out: { tab?: "check" | "agents"; repo?: string } = {};
    if (s.tab === "check" || s.tab === "agents") out.tab = s.tab;
    if (typeof s.repo === "string" && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(s.repo))
      out.repo = s.repo;
    return out;
  },
  head: ({ match }) =>
    pageHead(
      match.search.tab === "check"
        ? "botCheck"
        : match.search.tab === "agents"
          ? "botAgents"
          : "bot",
    ),
  component: BotPage,
});

const TABS: Array<{ id: BotTab; label: string; icon: LucideIcon }> = [
  { id: "team", label: "Team", icon: Bot },
  { id: "check", label: "Check", icon: ShieldCheck },
  { id: "agents", label: "Agents", icon: PlugZap },
];

const BOT_REPO = "https://github.com/Hankaws/aperture-bot";

const STEPS = [
  [
    "Ask",
    "Here, or with a comment that starts with /aperture on an issue or a pull request. A question is answered on the thread; every reply ends with suggestions you can tick.",
  ],
  [
    "It works",
    "On your GitHub runner, with your model key: it plans, makes the change, and runs Aperture Agent Check on it, with your tests in a container that has no network and no secrets.",
  ],
  [
    "You review",
    "A pull request only when nothing is red. Otherwise a reply with what is still red and the change it did not push.",
  ],
] as const;

function BotPage() {
  const search = Route.useSearch();
  const tab: BotTab = search.tab ?? "team";
  const { user, isPending } = useCurrentUserState();
  const [github, setGithub] = useState<GithubAccount | null>(null);

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    void githubStatus()
      .then((next) => !cancel && setGithub(next))
      .catch(() => !cancel && setGithub({ connected: false, login: null, last4: null }));
    return () => {
      cancel = true;
    };
  }, [user]);

  // Signed in with GitHub, on the Team tab: the team fills the page, under a short header.
  const working = tab === "team" && Boolean(user && github?.connected);
  if (tab !== "team")
    return (
      <PageFrame>
        <main className={SitePage.main}>
          <BotHeader tab={tab} />
          <div className="mt-8">
            {tab === "check" ? (
              <CheckGuide>
                {user && github?.connected && (
                  <>
                    <PanelBoundary name="Check a pull request" className="rounded-2xl">
                      <CheckPull />
                    </PanelBoundary>
                    <PanelBoundary name="Agent scorecard" className="rounded-2xl">
                      <AgentScorecard />
                    </PanelBoundary>
                  </>
                )}
              </CheckGuide>
            ) : (
              <AgentsGuide>
                <div className="mt-8">
                  {isPending ? (
                    <Skeleton className="h-40 rounded-2xl" />
                  ) : user ? (
                    <AgentTokens guide={false} />
                  ) : (
                    <p className="rounded-2xl border border-border bg-surface p-5 text-sm text-muted">
                      <Link
                        to="/login"
                        search={{ next: "/settings" }}
                        className="text-accent underline underline-offset-2"
                      >
                        Sign in
                      </Link>{" "}
                      to make a token for your agent.
                    </p>
                  )}
                </div>
              </AgentsGuide>
            )}
          </div>
        </main>
      </PageFrame>
    );

  return (
    <PageFrame>
      <main className={working ? "mx-auto w-full max-w-7xl px-4 py-6 sm:px-5" : SitePage.main}>
        {working ? (
          <div>
            <BotHeader tab={tab} />
            <p className="mt-3 hidden text-sm text-pretty text-muted sm:block">
              Your team of bots, one per repository. Talk each one through, send what it suggests,
              and watch it work. It opens a pull request only when Aperture Agent Check finds
              nothing red.
            </p>
          </div>
        ) : user && !isPending ? (
          <div>
            <BotHeader tab={tab} />
            <h2 className="mt-6 text-2xl font-medium tracking-tight">Your bot team</h2>
            <p className="mt-1.5 text-sm text-pretty text-muted">
              A bot for each repository: tell it what you want, and it opens a pull request only
              when Aperture Agent Check finds nothing red.
            </p>
          </div>
        ) : (
          <>
            <BotHeader tab={tab} />
            <h2 className="mt-8 text-4xl font-medium tracking-tight text-balance sm:text-5xl">
              The coding bot that checks before it pushes.
            </h2>
            <p className="mt-4 text-lg text-pretty text-muted">
              Give it a task on any of your repos and watch it work. It opens a pull request only
              when Aperture Agent Check finds nothing red.
            </p>
          </>
        )}

        {/* Right after the hero, before anything to set up: what the bot does, then how to start. */}
        {!working && <HowItWorks className="mt-10" />}

        <div className={working ? "mt-4" : "mt-10"}>
          {isPending || (user && !github) ? (
            <Skeleton className="h-40 rounded-2xl" aria-label="Loading" />
          ) : !user ? (
            <SignedOut />
          ) : !github?.connected ? (
            <div className="space-y-6">
              <SetUpSteps>
                <GithubAccountCard onAccount={setGithub} />
              </SetUpSteps>
              <TryTeamBot />
              <MyBotCard />
            </div>
          ) : (
            <PanelBoundary
              name="Aperture Bot"
              className="rounded-2xl border border-border bg-surface"
            >
              <BotTeam repo={search.repo} />
            </PanelBoundary>
          )}
        </div>

        {!isPending && !working && (
          <section className="mt-14 space-y-6" aria-labelledby="bot-team-sample">
            <h2 id="bot-team-sample" className="text-xl font-medium tracking-tight">
              What you will see
            </h2>
            {/* Signed out, the example is one to try: the sample bot, answering from recorded answers. */}
            {user ? <TeamPreview /> : <TryTeamBot heading="h3" />}
            <SampleFeed note="A week of the bots' work on two repositories: each ask, and what came of it." />
          </section>
        )}

        {/* The YAML steps come last. */}
        {working ? (
          <div className="mx-auto max-w-3xl">
            <HowItWorks className="mt-16" />
          </div>
        ) : (
          <ByHand />
        )}
      </main>
    </PageFrame>
  );
}

/**
 * Setting up the team, until it is done: two steps, the first open. Once
 * GitHub is connected the team's dashboard takes its place, with + for the
 * first bot.
 */
function SetUpSteps({ children }: { children: React.ReactNode }) {
  const step = "grid size-6 shrink-0 place-items-center rounded-full text-xs font-medium";
  return (
    <section
      aria-label="Set up your bots"
      className="rounded-2xl border border-border bg-surface p-4 sm:p-5"
    >
      <p className="text-sm font-medium">
        Set up your bots <span className="font-normal text-subtle">· 2 steps</span>
      </p>
      <ol className="mt-4 space-y-4">
        <li className="flex gap-3">
          <span className={cn(step, "bg-accent text-bg")} aria-hidden>
            1
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Connect GitHub</p>
            <p className="mt-0.5 text-xs text-pretty text-muted">
              Your bots read and write GitHub as you, with a token that has repo access.
            </p>
            <div className="mt-3">{children}</div>
          </div>
        </li>
        {/* Not yet: dimmed by colour (muted, subtle), not by opacity, which dropped the text under 4.5:1. The number too: at opacity 60 it was 3.2:1 dark and 2.7:1 light. */}
        <li className="flex gap-3">
          <span className={cn(step, "bg-elevated text-subtle ring-1 ring-border")} aria-hidden>
            2
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-muted">Make your first bot</p>
            <p className="mt-0.5 text-xs text-pretty text-subtle">
              Give it a name and a repository. It opens with the next step done.
            </p>
          </div>
        </li>
      </ol>
    </section>
  );
}

/** The page's name, and its three tabs: the bot team, Agent Check, and agents. */
function BotHeader({ tab }: { tab: BotTab }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="flex items-center gap-2.5 text-xs font-medium tracking-[0.16em] text-subtle uppercase">
        <BotAvatar size="sm" />
        {/* On a phone the tabs need the row: the mascot stands for the name. */}
        <span className="sr-only sm:not-sr-only">Aperture Bot</span>
      </h1>
      <nav aria-label="Aperture Bot" className="flex rounded-lg border border-border p-0.5">
        {TABS.map(({ id, label, icon: Icon }) => (
          <Link
            key={id}
            to="/bot"
            search={id === "team" ? {} : { tab: id }}
            aria-current={tab === id ? "page" : undefined}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm",
              tab === id ? "bg-elevated text-fg" : "text-muted hover:text-fg",
            )}
          >
            <Icon className="size-4" />
            {label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

function SignedOut() {
  return (
    <div className="rounded-2xl border border-border bg-surface p-6 text-center">
      <MeetSplash />
      <h2 className="meet-in text-xl font-medium tracking-tight">Aperture Bot</h2>
      <p className="meet-in meet-in-2 mt-1 text-sm text-pretty text-muted">
        Sign in to talk to it privately, or add it to a repository by hand.
      </p>
      <div className="meet-in meet-in-3 mt-5 flex flex-wrap justify-center gap-3">
        <Link to="/login" search={{ next: "/bot" }} className={cn(buttonVariants({ size: "md" }))}>
          Sign in
          <ArrowRight className="size-4" />
        </Link>
        <a href="#by-hand" className={cn(buttonVariants({ variant: "outline", size: "md" }))}>
          Add it to a repo by hand
        </a>
      </div>
      <p className="mt-4 text-xs leading-relaxed text-pretty text-subtle">
        Connect GitHub to ask for changes and follow each run. The same bot checks pull requests,
        and the Agents tab lets any agent check its own changes.
      </p>
    </div>
  );
}

/**
 * The bot needs no Aperture account: three steps in the repository, the same
 * as the README's, with the workflow this page would add for you. Anyone who
 * would rather not connect a GitHub token here can stop at this.
 */
function ByHand() {
  return (
    <section id="by-hand" className="mt-16 scroll-mt-20" aria-labelledby="bot-by-hand">
      <h2 id="bot-by-hand" className="text-xl font-medium tracking-tight">
        Add it to a repo by hand
      </h2>
      <p className="mt-2 text-sm text-pretty text-muted">
        No Aperture account: it runs on your GitHub runner with your model key.
      </p>
      <ol className="mt-5 space-y-3 text-sm text-pretty text-muted">
        <li>
          <span className="font-medium text-fg">1.</span> Add your model key as a repository secret:
          Settings, Secrets and variables, Actions, New repository secret. The workflow below reads{" "}
          <code className="font-mono text-xs">XAI_API_KEY</code>, for Grok; for another provider,
          set <code className="font-mono text-xs">provider</code> (
          <a href={`${BOT_REPO}#settings`} className="text-accent underline underline-offset-2">
            the action&apos;s settings
          </a>
          ).
        </li>
        <li>
          <span className="font-medium text-fg">2.</span> Let workflows open pull requests:
          Settings, Actions, General, Workflow permissions, tick &ldquo;Allow GitHub Actions to
          create and approve pull requests&rdquo;.
        </li>
        <li>
          <span className="font-medium text-fg">3.</span> Add this workflow, then comment{" "}
          <code className="font-mono text-xs">/aperture</code> and a task on an issue.
        </li>
      </ol>
      <CopyBlock title=".github/workflows/aperture-bot.yml" className="mt-4">
        {workflowFile("grok", "v1")}
      </CopyBlock>
    </section>
  );
}

function HowItWorks({ className }: { className: string }) {
  return (
    <section className={className} aria-labelledby="bot-how">
      <h2 id="bot-how" className="text-xl font-medium tracking-tight">
        How it works
      </h2>
      <ol className="mt-5 grid gap-3 sm:grid-cols-3">
        {STEPS.map(([title, text], i) => (
          <li key={title} className="rounded-2xl border border-border bg-elevated p-4">
            <p className="font-mono text-xs text-subtle">{i + 1}</p>
            <p className="mt-2 font-medium">{title}</p>
            <p className="mt-1 text-sm text-pretty text-muted">{text}</p>
          </li>
        ))}
      </ol>
      <p className="mt-5 text-sm text-pretty text-muted">
        This page only reads GitHub and posts your ask, with your token. The run and the model key
        stay on GitHub. The model you picked gets the code and the thread the bot reads for your
        ask, without the keys and passwords it finds in them. The bot never touches{" "}
        <code className="font-mono text-xs">.github/</code>, secrets files or lockfiles, never
        merges, and stops at its token budget.{" "}
        <a href={BOT_REPO} className="text-accent underline underline-offset-2">
          The action on GitHub
        </a>{" "}
        ·{" "}
        <Link
          to="/bot"
          search={{ tab: "check" }}
          className="text-accent underline underline-offset-2"
        >
          Aperture Agent Check
        </Link>
      </p>
    </section>
  );
}
