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
    a: "No. They run in your browser. Tests that need real Node run in your own CI with Agent Check.",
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

function WorksStrip() {
  return (
    <div className="flex shrink-0 items-center gap-10 pr-10 sm:gap-16 sm:pr-16">
      {WORKS_WITH.map((name) => (
        <span key={name} className="text-xl font-medium tracking-tight text-muted sm:text-3xl">
          {name}
        </span>
      ))}
    </div>
  );
}

function WorksWith() {
  return (
    <section className="overflow-hidden border-y border-border py-8" aria-label="Works with">
      <p className="text-center text-xs tracking-[0.22em] text-subtle uppercase">Your key</p>
      <div className="marquee-fade mt-6 overflow-hidden">
        <div className="logo-marquee flex w-max">
          <WorksStrip />
          <WorksStrip />
        </div>
      </div>
    </section>
  );
}

export function Landing() {
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav overlay />
      <main>
        <section className="px-4 pt-24 pb-8 sm:px-5 sm:pt-28">
          <div className="mx-auto flex w-full max-w-6xl flex-col">
            <h1 className="max-w-6xl text-[clamp(2.5rem,5.6vw,4.75rem)] leading-[0.92] font-medium tracking-[-0.03em]">
              Open-source, deterministic checks{" "}
              <span className="block">for AI agents&apos; pull requests.</span>
            </h1>
            <p className="mt-6 max-w-3xl text-lg text-pretty text-muted sm:text-xl">
              Paste the link someone sent you, or see one an agent got wrong.
            </p>
            <HeroCheck />
            <p className="mt-4 max-w-3xl text-sm text-pretty text-muted">
              The agent in the editor follows the same rule. It does not call a change done until a
              check agrees, and the last line of its reply is that check.
            </p>
            <p className="mt-6 max-w-3xl text-base text-pretty text-muted">
              It tells you what the agent got wrong, including a change that weakens the tests, and
              what it could not check. You can also add one step so every pull request is checked.
            </p>
            <p className="mt-3 max-w-3xl text-sm text-pretty text-muted sm:text-base">
              {benchmarkCopy}{" "}
              <Link to="/benchmark" className="text-fg underline underline-offset-2">
                See the list →
              </Link>
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-3 text-lg">
              <Link to="/bot" search={{ tab: "check" }} className="w-fit text-muted hover:text-fg">
                Add one step to your pull requests →
              </Link>
              <OpenLink className="w-fit text-muted hover:text-fg" label="Open the editor →" />
            </div>
            <p className="mt-3 text-sm text-muted">
              In the editor, choose “Try the demo” to run a recorded example without signing in or
              using an API key.
            </p>
            <div className="mt-12">
              <CatchDemo />
            </div>
          </div>
        </section>

        <WorksWith />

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
              className="text-center text-[clamp(3rem,7vw,6rem)] leading-[0.9] font-medium tracking-[-0.03em]"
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
          <h2 className="text-[clamp(3rem,7vw,6rem)] leading-[0.9] font-medium tracking-[-0.03em]">
            Questions
          </h2>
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
