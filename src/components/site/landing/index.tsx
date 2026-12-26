import { Link } from "@tanstack/react-router";
import { SiteNav } from "@/components/site/site-nav";
import { SiteFooter } from "@/components/site/site-footer";
import { PricingTable } from "@/components/site/pricing-table";
import { homepageBenchmarkCopy } from "@/lib/bench/hero-copy";
import type { BenchSummary } from "@/lib/bench/run";
import { showPricing } from "@/lib/billing/pricing-visible";
import { PRICING_INTRO } from "@/lib/billing/plans";
import { summary as benchSummary } from "@/lib/bench/results.json";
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

export function Landing() {
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav overlay />
      <main>
        <section className="px-4 pt-28 pb-16 sm:px-5 sm:pt-36 sm:pb-24">
          <div className="mx-auto flex w-full max-w-6xl flex-col">
            <h1 className="max-w-4xl text-[clamp(2.75rem,5.2vw,4.5rem)] leading-[0.96] font-medium tracking-[-0.03em]">
              Open-source, deterministic checks{" "}
              <span className="block">for AI agents&apos; pull requests.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg text-pretty text-muted">
              Paste a pull request link. It says what the agent got wrong, and what it could not
              check.
            </p>
            <HeroCheck />
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-muted">
              <Link to="/bot" search={{ tab: "check" }} className="hover:text-fg">
                Add one step to your pull requests
              </Link>
              <OpenLink className="hover:text-fg" label="Open the editor" />
            </div>
          </div>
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
