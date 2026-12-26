import { Link } from "@tanstack/react-router";
import { SiteFooter } from "@/components/site/site-footer";
import { SiteTabs } from "@/components/site/site-tabs";
import { PricingTable } from "@/components/site/pricing-table";
import { homepageBenchmarkCopy } from "@/lib/bench/hero-copy";
import type { BenchSummary } from "@/lib/bench/run";
import { showPricing } from "@/lib/billing/pricing-visible";
import { PRICING_INTRO } from "@/lib/billing/plans";
import { summary as benchSummary } from "@/lib/bench/results.json";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { UserButton } from "@/lib/auth/gates";
import { CatchDemo } from "./catch-demo";
import { AgentCheckStory, AgentsStory } from "./beyond";
import { AskStory, ChecksStory, Vision } from "./story";
import { EditorStory } from "./editor-story";
import { HeroCheck } from "./hero-check";

const benchmarkCopy = homepageBenchmarkCopy(benchSummary as BenchSummary);

const FAQ = [
  {
    q: "Can I try it without a key?",
    a: "Yes. The public demo plays recorded runs and calls no model. Sign in and add your own key to use a real one.",
  },
  {
    q: "Whose model is it?",
    a: "Yours. Your key, or Ollama or LM Studio on your computer. There is no shared key.",
  },
  {
    q: "Do the tests cost anything?",
    a: "In the browser, no. Tests that need real Node run in your own GitHub Actions, or in the hosted sandbox on Pro and Team.",
  },
  {
    q: "Can my own agent use the checks?",
    a: "Yes. Aperture is an MCP server. Make a token in Settings → Agents and add it to your agent.",
  },
  {
    q: "Can I take the code with me?",
    a: "Yes. Download a zip. Files like .env are left out.",
  },
  {
    q: "Is it paid?",
    a: PRICING_INTRO,
  },
];

/**
 * The editor is open to everyone: the demo needs no account, so this goes
 * straight to /app. Sign-in is asked for only when you send to a model or save.
 */
function OpenLink({ className, label }: { className?: string; label: string }) {
  return (
    <Link to="/app" className={className}>
      {label}
    </Link>
  );
}

const WORKS_WITH = [
  "Grok",
  "OpenAI",
  "Anthropic",
  "Gemini",
  "DeepSeek",
  "Ollama",
  "LM Studio",
] as const;

function WorksWith() {
  return (
    <section className="border-y border-border py-10" aria-label="Works with">
      <p className="text-center text-xs tracking-[0.22em] text-subtle uppercase">Your key</p>
      <ul className="mx-auto mt-5 flex max-w-4xl flex-wrap items-center justify-center gap-x-8 gap-y-3 px-4 sm:gap-x-12">
        {WORKS_WITH.map((name) => (
          <li key={name} className="text-sm font-medium tracking-tight text-muted sm:text-base">
            {name}
          </li>
        ))}
      </ul>
    </section>
  );
}

function LandingBar() {
  const { user, isPending } = useCurrentUserState();
  const link = "text-sm text-muted hover:text-fg";
  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-30 flex justify-center px-3 pt-4 sm:px-6">
      <div className="pointer-events-auto flex h-14 w-full max-w-5xl items-center gap-3 rounded-full border border-border bg-surface px-3 shadow-[var(--shadow-float)] sm:gap-6 sm:px-5">
        <Link to="/" className="shrink-0 pl-2 text-sm font-medium tracking-tight text-fg">
          Aperture
        </Link>
        <nav className="hidden items-center gap-6 lg:flex" aria-label="Sections">
          <Link to="/bot" className={link}>
            Bot
          </Link>
          <Link to="/docs" className={link}>
            Docs
          </Link>
          {showPricing && (
            <Link to="/pricing" className={link}>
              Pricing
            </Link>
          )}
        </nav>
        <div className="ml-auto flex items-center gap-2 sm:gap-4">
          <SiteTabs />
          {!isPending && !user && (
            <Link to="/login" search={{ next: "/app" }} className={`${link} hidden sm:inline`}>
              Sign in
            </Link>
          )}
          {user && <UserButton compact />}
          <Link
            to="/check"
            className="inline-flex h-9 items-center rounded-full bg-fg px-4 text-sm font-medium text-bg"
          >
            Check a PR
          </Link>
        </div>
      </div>
    </header>
  );
}

export function Landing() {
  return (
    <div className="marketing min-h-dvh bg-bg text-fg">
      <LandingBar />
      <main>
        <section className="flex min-h-dvh flex-col items-center justify-center px-6 pt-24 pb-20 text-center">
          <h1 className="max-w-4xl text-[clamp(2.75rem,6.4vw,5.25rem)] leading-[0.96] font-medium tracking-[-0.045em]">
            Open-source, deterministic checks for AI agents' pull requests.
          </h1>
          <p className="mt-6 max-w-xl text-lg text-pretty text-muted">
            Paste a pull request link. It says what the agent got wrong, and what it could not
            check.
          </p>
          <div className="mt-10 flex flex-wrap items-center justify-center gap-x-8 gap-y-3">
            <Link
              to="/check"
              className="inline-flex h-12 items-center rounded-full bg-fg px-6 text-sm font-medium text-bg"
            >
              Check a pull request
            </Link>
            <OpenLink className="text-sm text-muted hover:text-fg" label="Open the editor" />
          </div>
        </section>

        <section className="mx-auto w-full max-w-3xl px-6 pb-20">
          <HeroCheck />
        </section>

        <WorksWith />

        <section className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-5 sm:py-24">
          <CatchDemo />
          <p className="mt-6 max-w-2xl text-sm text-pretty text-muted">
            Or open the editor and choose “Try the demo”. No account and no API key. {benchmarkCopy}{" "}
            <Link to="/benchmark" className="text-fg underline underline-offset-2">
              See the list →
            </Link>
          </p>
        </section>

        <AskStory />
        <ChecksStory />
        <EditorStory />
        <Vision />
        <AgentsStory />
        <AgentCheckStory />

        {showPricing && (
          <section
            className="mx-auto max-w-6xl px-4 py-16 sm:px-5 sm:py-28"
            aria-labelledby="plans-heading"
          >
            <h2
              id="plans-heading"
              className="text-center text-3xl font-medium tracking-tight sm:text-4xl"
            >
              Plans
            </h2>
            <p className="mx-auto mt-6 max-w-2xl text-center text-lg text-muted sm:text-xl">
              {PRICING_INTRO}
            </p>
            <div className="mt-10">
              <PricingTable />
            </div>
          </section>
        )}

        <section className="mx-auto max-w-3xl px-4 py-16 sm:px-5 sm:py-28">
          <h2 className="text-3xl font-medium tracking-tight sm:text-4xl">Questions</h2>
          <div className="mt-12 border-t border-border">
            {FAQ.map((item) => (
              <details key={item.q} className="group border-b border-border py-5">
                <summary className="cursor-pointer list-none text-lg [&::-webkit-details-marker]:hidden">
                  <span className="flex items-center justify-between gap-4">
                    {item.q}
                    <span className="text-subtle group-open:hidden">+</span>
                  </span>
                </summary>
                <p className="mt-3 max-w-prose text-base leading-relaxed text-muted">{item.a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
