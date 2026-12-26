import { Link } from "@tanstack/react-router";
import { SiteNav } from "@/components/site/site-nav";
import { SiteFooter } from "@/components/site/site-footer";
import { PricingTable } from "@/components/site/pricing-table";
import { homepageBenchmarkCopy } from "@/lib/bench/hero-copy";
import type { BenchSummary } from "@/lib/bench/run";
import { showPricing } from "@/lib/billing/pricing-visible";
import { PRICING_INTRO } from "@/lib/billing/plans";
import { summary as benchSummary } from "@/lib/bench/results.json";
import { ACTION_USES, RUN_EXAMPLE } from "../../../../packages/agent-check/src/run-example.ts";
import { HeroCheck } from "./hero-check";

const benchmarkCopy = homepageBenchmarkCopy(benchSummary as BenchSummary);

const STEPS = [
  ["Propose", "The model stages a change. The file stays."],
  ["Check", "Six checks run on that change. No model grades it."],
  ["Decide", "You press Apply. A red check does not."],
] as const;

const DOORS = [
  {
    title: "Editor",
    body: "The TypeScript compiler runs in your tab. Nothing to install.",
    to: "/app" as const,
    label: "Open the editor",
  },
  {
    title: "Bot",
    body: "One bot per repository. It opens a pull request only when the checks are clear.",
    to: "/bot" as const,
    label: "Open Bot",
  },
  {
    title: "Your agent",
    body: "Claude Code, Cursor, or Grok Bot can ask for the same checks before it writes.",
    to: "/bot" as const,
    search: { tab: "agents" as const },
    label: "Connect an agent",
  },
] as const;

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
    q: "Is it paid?",
    a: PRICING_INTRO,
  },
];

/** The line Agent Check marks on the example pull request. The list of rows lives on /bot. */
function MarkedLine() {
  const cart = RUN_EXAMPLE.base["src/cart.ts"] ?? "";
  const lines = [10, 11].map((n) => ({ n, text: cart.split("\n")[n - 1] ?? "" }));
  const types = RUN_EXAMPLE.rows.find((row) => row.label === "Types");
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-surface">
      <div className="flex h-10 items-center gap-2 border-b border-border px-4">
        <span className="size-2 rounded-full bg-border" />
        <span className="size-2 rounded-full bg-border" />
        <span className="size-2 rounded-full bg-border" />
        <span className="ml-2 font-mono text-xs text-subtle">src/cart.ts</span>
      </div>
      <div className="p-5">
        <p className="font-mono text-xs text-subtle [overflow-wrap:anywhere]">
          - uses: {ACTION_USES}
        </p>
        <div className="mt-4 overflow-hidden rounded-xl border border-border">
          {lines.map((line) => {
            const marked = line.n === 11;
            return (
              <div
                key={line.n}
                className={`flex gap-3 border-t border-border px-3 py-2 font-mono text-xs first:border-t-0 ${marked ? "bg-danger/10 text-fg" : "text-muted"}`}
              >
                <span className={`w-6 shrink-0 ${marked ? "text-danger" : "text-subtle"}`}>
                  {line.n}
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{line.text}</span>
              </div>
            );
          })}
          {types && (
            <p className="border-t border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
              {types.label}: {types.detail.replace(/^src\/cart\.ts:\s*/, "")}
            </p>
          )}
        </div>
        <p className="mt-3 text-sm text-muted">
          Tests that need Node are not run in the browser. The line says which, and what they would
          cost.
        </p>
      </div>
    </div>
  );
}

export function Landing() {
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav />
      <main>
        <section className="px-4 pt-16 pb-8 sm:px-5 sm:pt-24">
          <div className="mx-auto w-full max-w-6xl">
            <h1 className="max-w-4xl text-[clamp(2.6rem,6vw,4.75rem)] leading-[0.95] font-medium tracking-[-0.03em] text-balance">
              The model does not grade its own homework.
            </h1>
            <p className="mt-6 max-w-2xl text-lg text-pretty text-muted sm:text-xl">
              A second program, with no model in it, says pass or fail on an agent's pull request.
              Before you merge.
            </p>
            <p className="mt-4 max-w-2xl text-sm text-pretty text-muted">
              {benchmarkCopy}{" "}
              <Link to="/benchmark" className="text-fg underline underline-offset-2">
                See the list
              </Link>
            </p>
            <HeroCheck />
            <p className="mt-4 text-sm text-muted">
              Your key. No shared model.{" "}
              <Link to="/app" className="text-fg underline underline-offset-2">
                Open the editor
              </Link>
            </p>
          </div>
        </section>

        <section className="border-t border-border">
          <div className="mx-auto grid max-w-6xl items-start gap-12 px-4 py-16 sm:px-5 sm:py-24 lg:grid-cols-2">
            <div>
              <h2 className="max-w-md text-[clamp(2rem,4vw,3rem)] leading-[1] font-medium tracking-[-0.03em] text-balance">
                One line, marked.
              </h2>
              <p className="mt-4 max-w-sm text-lg text-muted">
                <code className="text-fg">formatPrice</code> was called with one argument. It now
                takes two. The check says so on the line, and does not merge it.
              </p>
            </div>
            <MarkedLine />
          </div>
        </section>

        <section className="border-t border-border" aria-label="Propose, check, decide">
          <ol className="mx-auto grid max-w-6xl gap-10 px-4 py-16 sm:px-5 sm:py-24 md:grid-cols-3">
            {STEPS.map(([title, body]) => (
              <li key={title}>
                <h2 className="text-2xl font-medium tracking-tight">{title}</h2>
                <p className="mt-2 max-w-xs text-muted">{body}</p>
              </li>
            ))}
          </ol>
        </section>

        {showPricing && (
          <section className="border-t border-border" aria-labelledby="plans-heading">
            <div className="mx-auto max-w-6xl px-4 py-16 sm:px-5 sm:py-24">
              <h2 id="plans-heading" className="text-2xl font-medium tracking-tight">
                Price
              </h2>
              <p className="mt-3 max-w-2xl text-lg text-muted">{PRICING_INTRO}</p>
              <div className="mt-8">
                <PricingTable />
              </div>
            </div>
          </section>
        )}

        <section className="border-t border-border" aria-label="Also">
          <ul className="mx-auto grid max-w-6xl gap-8 px-4 py-16 sm:px-5 sm:py-24 md:grid-cols-3">
            {DOORS.map((door) => (
              <li key={door.title}>
                <h2 className="text-lg font-medium">{door.title}</h2>
                <p className="mt-2 text-muted">{door.body}</p>
                {"search" in door ? (
                  <Link
                    to={door.to}
                    search={door.search}
                    className="mt-3 inline-flex min-h-6 items-center text-fg"
                  >
                    {door.label} →
                  </Link>
                ) : (
                  <Link to={door.to} className="mt-3 inline-flex min-h-6 items-center text-fg">
                    {door.label} →
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </section>

        <section className="mx-auto max-w-3xl px-4 py-16 sm:px-5 sm:py-24">
          <h2 className="text-2xl font-medium tracking-tight">Questions</h2>
          <div className="mt-8 border-t border-border">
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
