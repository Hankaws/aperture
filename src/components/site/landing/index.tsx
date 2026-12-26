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
        <section className="px-4 pt-28 sm:px-5 sm:pt-32">
          <div className="mx-auto grid min-h-[58vh] w-full max-w-6xl items-start gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-16">
            <div>
              <h1 className="text-[clamp(3.5rem,7.5vw,6.25rem)] leading-[0.9] font-medium tracking-[-0.04em]">
                Check it
                <span className="block">before you merge.</span>
              </h1>
              <div className="mt-8 flex flex-wrap items-center gap-3">
                <OpenLink
                  className="inline-flex h-11 items-center rounded-full bg-fg px-5 text-sm font-medium text-bg hover:bg-fg/90"
                  label="Open the editor"
                />
                {showPricing ? (
                  <Link
                    to="/pricing"
                    className="inline-flex h-11 items-center rounded-full border border-border px-5 text-sm text-fg hover:border-fg/30"
                  >
                    Compare plans
                  </Link>
                ) : (
                  <Link
                    to="/bot"
                    search={{ tab: "check" }}
                    className="inline-flex h-11 items-center rounded-full border border-border px-5 text-sm text-fg hover:border-fg/30"
                  >
                    Add one step
                  </Link>
                )}
              </div>
            </div>
            <p className="max-w-sm text-lg text-pretty text-muted lg:pt-4">
              Open-source, deterministic checks for AI agents' pull requests. Paste a link. It says
              what the agent got wrong, and what it could not check.
            </p>
          </div>

          <div className="mx-auto w-full max-w-6xl border-t border-border pt-8">
            <p className="text-sm text-subtle">Products</p>
            <div className="mt-5 grid gap-4 md:grid-cols-3">
              <article className="flex min-h-80 flex-col rounded-3xl border border-border bg-surface p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-2xl font-medium">Check</h2>
                  <span className="text-xs tracking-[0.16em] text-subtle uppercase">A link</span>
                </div>
                <p className="mt-3 max-w-[16rem] text-sm leading-relaxed text-muted">
                  Paste a pull request. The failing line is marked. Nothing is merged.
                </p>
                <div className="mt-auto flex flex-col items-end gap-3 pt-8">
                  <p className="product-in rounded-full bg-elevated px-3 py-1.5 text-sm">
                    Why did the cart test fail?
                  </p>
                  <div className="product-in mr-6 w-full max-w-[15rem] rounded-2xl border border-border bg-bg px-3 py-2.5 shadow-[var(--shadow-float)] [animation-delay:1.1s]">
                    <p className="font-mono text-xs text-subtle">src/cart.ts</p>
                    <p className="mt-1 font-mono text-xs">
                      <span className="text-danger">11</span> const total = cart.total
                    </p>
                    <p className="mt-1 text-sm text-danger">used before it is set</p>
                  </div>
                </div>
              </article>
              <article className="flex min-h-80 flex-col rounded-3xl border border-border bg-surface p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-2xl font-medium">Editor</h2>
                  <span className="text-xs tracking-[0.16em] text-subtle uppercase">Apply</span>
                </div>
                <p className="mt-3 max-w-[16rem] text-sm leading-relaxed text-muted">
                  The agent changes the file. Nothing is written until you press Apply.
                </p>
                <div className="product-in mt-auto rounded-2xl border border-border bg-bg px-3 py-2.5 font-mono text-xs leading-relaxed shadow-[var(--shadow-float)] [animation-delay:0.4s]">
                  <p className="text-subtle">src/old-tax.ts</p>
                  <p className="mt-2 text-danger">− old tax path</p>
                  <p className="product-in text-ok [animation-delay:1.4s]">
                    + the total is set first
                  </p>
                  <p className="product-in mt-3 [animation-delay:2s]">
                    <span className="inline-flex h-7 items-center rounded-full bg-fg px-3 font-sans text-xs font-medium text-bg">
                      Apply
                    </span>
                  </p>
                </div>
              </article>
              <article className="flex min-h-80 flex-col rounded-3xl border border-border bg-surface p-5">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-2xl font-medium">Bot</h2>
                  <span className="text-xs tracking-[0.16em] text-subtle uppercase">GitHub</span>
                </div>
                <p className="mt-3 max-w-[16rem] text-sm leading-relaxed text-muted">
                  A bot on the repository. A red check stops the pull request.
                </p>
                <div className="product-in mt-auto max-w-[15rem] rounded-2xl border border-border bg-bg px-3.5 py-3 shadow-[var(--shadow-float)] [animation-delay:0.7s]">
                  <p className="text-xs text-subtle">Open · #490</p>
                  <p className="mt-1 text-sm font-medium">Set the cart total</p>
                  <p className="product-in mt-2 text-xs text-danger [animation-delay:1.8s]">
                    Held back. The check is red.
                  </p>
                </div>
              </article>
            </div>
          </div>

          <div className="mx-auto mt-16 w-full max-w-6xl pb-16">
            <HeroCheck />
            <p className="mt-4 text-sm text-muted">
              <Link to="/bot" search={{ tab: "check" }} className="hover:text-fg">
                Add one step to your pull requests
              </Link>
            </p>
            <p className="mt-8 text-sm text-pretty text-muted">
              Or open the editor and choose “Try the demo”. No account and no API key.{" "}
              {benchmarkCopy}{" "}
              <Link to="/benchmark" className="text-fg underline underline-offset-2">
                See the list
              </Link>
            </p>
            <div className="mt-16">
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
