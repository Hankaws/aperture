import { useRef } from "react";
import { Link } from "@tanstack/react-router";
import { useScrollParallax } from "./use-scroll-parallax";
import { SiteNav } from "@/components/site/site-nav";
import { SiteFooter } from "@/components/site/site-footer";
import { PricingTable } from "@/components/site/pricing-table";
import { MascotAvatar } from "@/components/bot/mascot";
import { mascotFor } from "@/lib/bot/mascot";
import { showPricing } from "@/lib/billing/pricing-visible";
import { PRICING_INTRO } from "@/lib/billing/plans";
import { AgentCheckStory, AgentsStory } from "./beyond";
import { AskStory, ChecksStory, Vision } from "./story";
import { EditorStory } from "./editor-story";
import { HeroLine, Reveal } from "./reveal";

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

function PrivacyModes() {
  return (
    <section
      className="border-t border-border px-4 py-20 sm:px-6 sm:py-24"
      aria-labelledby="privacy-modes-heading"
    >
      <div className="mx-auto w-full max-w-6xl">
        <Reveal>
          <p className="text-xs font-medium tracking-[0.22em] text-subtle uppercase">
            Two privacy modes
          </p>
          <h2
            id="privacy-modes-heading"
            className="mt-4 text-4xl font-medium tracking-[-0.03em] text-balance sm:text-6xl"
          >
            You pick what leaves the room.
          </h2>
          <p className="mt-4 max-w-3xl text-base text-muted sm:text-lg">
            Standard trims what the model sees. Enterprise sends none of your company data at all.
          </p>
        </Reveal>
        <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2">
          <Reveal card delay={80} className="flex">
            <article className="flex w-full flex-col rounded-3xl border border-border bg-surface p-6 sm:p-8">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="text-2xl font-medium tracking-tight">Standard</h3>
                <p className="text-xs font-medium tracking-[0.16em] text-subtle uppercase">
                  Minimal snippets
                </p>
              </div>
              <ul className="mt-6 divide-y divide-border border-y border-border text-base leading-7 text-muted">
                <li className="flex gap-3 py-4">
                  <span aria-hidden="true" className="text-subtle">
                    •
                  </span>
                  <span>Aperture handles retrieval itself before calling the model.</span>
                </li>
                <li className="flex gap-3 py-4">
                  <span aria-hidden="true" className="text-subtle">
                    •
                  </span>
                  <span>
                    Only the smallest relevant snippets are sent—never a full dump of your data.
                  </span>
                </li>
                <li className="flex gap-3 py-4">
                  <span aria-hidden="true" className="text-subtle">
                    •
                  </span>
                  <span>Lower exposure and tighter context out of the box.</span>
                </li>
              </ul>
            </article>
          </Reveal>
          <Reveal card delay={160} className="flex">
            <article className="flex w-full flex-col rounded-3xl border border-fg/30 bg-surface p-6 sm:p-8">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h3 className="text-2xl font-medium tracking-tight">Enterprise</h3>
                <p className="text-xs font-medium tracking-[0.16em] text-muted uppercase">
                  Spec-only · 0% raw data leakage
                </p>
              </div>
              <ul className="mt-6 divide-y divide-border border-y border-border text-base leading-7 text-muted">
                <li className="flex gap-3 py-4">
                  <span aria-hidden="true" className="text-subtle">
                    •
                  </span>
                  <span>The model only ever sees specs written by you.</span>
                </li>
                <li className="flex gap-3 py-4">
                  <span aria-hidden="true" className="text-subtle">
                    •
                  </span>
                  <span>Raw company data never reaches an external model provider.</span>
                </li>
                <li className="flex gap-3 py-4">
                  <span aria-hidden="true" className="text-subtle">
                    •
                  </span>
                  <span>Built for teams that need a hard boundary, not a policy promise.</span>
                </li>
              </ul>
            </article>
          </Reveal>
        </div>
        <Reveal delay={200}>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link
              to="/privacy"
              className="inline-flex h-11 items-center rounded-full bg-fg px-5 text-sm font-medium text-bg hover:bg-fg/90"
            >
              Read what leaves the browser
            </Link>
            <Link
              to="/pricing"
              className="inline-flex h-11 items-center rounded-full border border-border px-5 text-sm text-fg hover:border-fg/30"
            >
              See plans
            </Link>
          </div>
        </Reveal>
      </div>
    </section>
  );
}

function WorksWith() {
  return (
    <section className="overflow-hidden border-y border-border py-8" aria-label="Works with">
      <Reveal>
        <p className="text-center text-xs tracking-[0.22em] text-subtle uppercase">Your key</p>
      </Reveal>
      <Reveal delay={120}>
        <div className="marquee-fade mt-6 overflow-hidden">
          <div className="logo-marquee flex w-max">
            <WorksStrip />
            <WorksStrip />
          </div>
        </div>
      </Reveal>
    </section>
  );
}

/** `checkoutOpen`: whether this server sells the paid plans, left out when that is not known. */
export function Landing({ checkoutOpen }: { checkoutOpen?: boolean }) {
  const mainRef = useRef<HTMLElement>(null);
  useScrollParallax(mainRef);
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav overlay />
      <main ref={mainRef}>
        <section className="mo-hero relative isolate pt-28 sm:pt-32">
          <div className="mo-hero-glow" aria-hidden="true" />
          <div className="mx-auto grid min-h-[54vh] w-full max-w-6xl items-start gap-10 px-4 sm:px-5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)] lg:gap-16">
            <div>
              <h1 className="text-[clamp(2.25rem,3.9vw,3.65rem)] leading-[0.98] font-medium tracking-[-0.035em]">
                <HeroLine delay={60}>Your AI agent writes it.</HeroLine>
                <HeroLine delay={170}>Aperture catches it</HeroLine>
                <HeroLine delay={280}>before you merge.</HeroLine>
              </h1>
              <Reveal immediate delay={180}>
                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <Link
                    to="/check"
                    className="mo-hero-cta relative isolate inline-flex h-11 items-center overflow-hidden rounded-full bg-fg px-5 text-sm font-medium text-bg hover:bg-fg/90"
                  >
                    Check a pull request
                  </Link>
                  <OpenLink
                    className="inline-flex h-11 items-center rounded-full border border-border px-5 text-sm text-fg hover:border-fg/30"
                    label="Open the editor"
                  />
                  {showPricing ? (
                    <Link
                      to="/pricing"
                      className="inline-flex h-11 items-center px-2 text-sm text-muted underline-offset-4 hover:text-fg hover:underline"
                    >
                      Compare plans
                    </Link>
                  ) : (
                    <Link
                      to="/bot"
                      search={{ tab: "check" }}
                      className="inline-flex h-11 items-center px-2 text-sm text-muted underline-offset-4 hover:text-fg hover:underline"
                    >
                      Add one step
                    </Link>
                  )}
                </div>
              </Reveal>
            </div>
            <Reveal immediate delay={140}>
              <p className="max-w-sm text-lg text-pretty text-muted lg:pt-4">
                Open-source, deterministic checks for AI-written pull requests—no LLM guessing. See
                exact failures, and what still needs human review. Start with a public GitHub pull
                request: no sign-in, nothing to install.
              </p>
            </Reveal>
          </div>

          <div className="mx-auto w-full max-w-6xl border-t border-border px-4 pt-10 pb-16 sm:px-5">
            <Reveal immediate delay={180}>
              <p className="text-sm text-subtle">Products</p>
            </Reveal>
            <div className="mt-6 grid grid-cols-1 items-stretch gap-4 lg:grid-cols-3">
              <Reveal immediate card sheen delay={160} className="flex">
                <Link
                  to="/check"
                  className="flex w-full flex-col overflow-hidden rounded-3xl bg-surface focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
                >
                  <span className="px-6 pt-6 sm:px-7 sm:pt-7">
                    <span className="flex items-baseline justify-between gap-4">
                      <span className="text-2xl font-medium tracking-tight">Check</span>
                      <span className="text-xs font-medium tracking-[0.16em] text-subtle uppercase">
                        A link
                      </span>
                    </span>
                    <span className="mt-3 block text-sm leading-6 text-muted lg:min-h-24">
                      Paste a pull request. A second program, with no model in it, marks the line
                      that failed and says what it could not check. Nothing here is merged.
                    </span>
                  </span>
                  <span className="mo-preview-enter relative mt-6 h-80">
                    <span className="absolute inset-x-6 bottom-0 flex h-64 items-end gap-2 sm:inset-x-7">
                      <span className="h-[30%] flex-1 rounded-t-md bg-elevated" />
                      <span className="h-[48%] flex-1 rounded-t-md bg-elevated" />
                      <span className="h-[40%] flex-1 rounded-t-md bg-elevated" />
                      <span className="h-[62%] flex-1 rounded-t-md bg-elevated" />
                      <span className="product-bar h-[94%] w-10 rounded-t-md bg-accent" />
                    </span>
                    <span className="absolute top-2 right-6 z-20 rounded-full bg-elevated px-3.5 py-2 text-sm shadow-[var(--shadow-float)] sm:right-7">
                      Why did the cart test fail?
                    </span>
                    <span className="absolute bottom-16 left-6 z-10 w-[72%] rounded-2xl bg-bg px-4 py-4 shadow-[var(--shadow-float)] sm:left-7">
                      <span className="flex items-center gap-2 text-xs text-subtle">
                        <span className="size-2 rounded-full bg-danger" />
                        Check
                        <span className="ml-auto">2 lines</span>
                      </span>
                      <span className="mt-3 block text-4xl leading-none font-medium tracking-tight">
                        Held back
                      </span>
                      <span className="mt-2 block text-sm leading-5 text-muted">
                        src/cart.ts is used before it is set.
                      </span>
                    </span>
                  </span>
                </Link>
              </Reveal>
              <Reveal immediate card sheen delay={240} className="flex">
                <Link
                  to="/bot"
                  className="flex w-full flex-col overflow-hidden rounded-3xl bg-surface focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
                >
                  <span className="px-6 pt-6 sm:px-7 sm:pt-7">
                    <span className="flex items-baseline justify-between gap-4">
                      <span className="text-2xl font-medium tracking-tight">Bot</span>
                      <span className="text-xs font-medium tracking-[0.16em] text-subtle uppercase">
                        GitHub
                      </span>
                    </span>
                    <span className="mt-3 block text-sm leading-6 text-muted lg:min-h-24">
                      A bot on the repository reads the change. A red check hands the pull request
                      back. It does not open one until the checks are clear.
                    </span>
                  </span>
                  <span className="mo-preview-enter mt-6 flex h-80 flex-col items-center justify-between px-6 pb-6 sm:px-7">
                    <span className="w-full rounded-2xl bg-elevated px-4 py-4 shadow-[var(--shadow-float)]">
                      <span className="block text-xs text-subtle">Needs your OK</span>
                      <span className="mt-1 block text-lg font-medium">Pull request #490</span>
                      <span className="mt-0.5 block text-sm text-muted">Set the cart total</span>
                      <span className="mt-4 flex h-8 items-center gap-3 text-sm">
                        <span className="inline-flex h-8 items-center rounded-full bg-bg px-3">
                          Hold it
                        </span>
                        <span className="text-muted">Edit first</span>
                      </span>
                    </span>
                    <span className="flex items-end justify-center gap-3">
                      <MascotAvatar mascot={mascotFor("pebble")} size={72} label="" />
                      <MascotAvatar mascot={mascotFor("lens")} size={96} label="" />
                      <MascotAvatar mascot={mascotFor("iris")} size={72} label="" />
                    </span>
                  </span>
                </Link>
              </Reveal>
              <Reveal immediate card sheen delay={320} className="flex">
                <Link
                  to="/app"
                  className="flex w-full flex-col overflow-hidden rounded-3xl bg-surface focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
                >
                  <span className="px-6 pt-6 sm:px-7 sm:pt-7">
                    <span className="flex items-baseline justify-between gap-4">
                      <span className="text-2xl font-medium tracking-tight">Editor</span>
                      <span className="text-xs font-medium tracking-[0.16em] text-subtle uppercase">
                        Apply
                      </span>
                    </span>
                    <span className="mt-3 block text-sm leading-6 text-muted lg:min-h-24">
                      The agent proposes changes. Nothing is written until you press Apply.
                    </span>
                  </span>
                  <span className="mo-preview-enter mx-6 mt-6 mb-6 flex flex-1 flex-col overflow-hidden rounded-xl border border-border bg-bg shadow-[var(--shadow-float)] sm:mx-7">
                    <span className="flex h-9 items-center gap-2 border-b border-border bg-surface px-3 text-xs">
                      <span className="text-subtle">shop</span>
                      <span className="rounded-md bg-bg px-2 py-0.5 text-fg">cart.ts</span>
                    </span>
                    <span className="flex flex-1 flex-col">
                      <span className="flex-1 py-3 font-mono text-[13px] leading-7 text-muted lg:text-xs">
                        <span className="grid grid-cols-[2.75rem_1fr] items-baseline px-4 lg:grid-cols-[1.75rem_1fr] lg:px-2.5">
                          <span className="pr-3 text-right text-subtle tabular-nums lg:pr-2">
                            10
                          </span>
                          <span className="truncate">let tax = oldTax()</span>
                        </span>
                        <span className="editor-line grid grid-cols-[2.75rem_1fr] items-baseline bg-ok/15 px-4 text-ok lg:grid-cols-[1.75rem_1fr] lg:px-2.5 [[data-theme=light]_&]:text-emerald-900">
                          <span className="pr-3 text-right tabular-nums lg:pr-2">11</span>
                          <span className="truncate">
                            + let total = 0
                            <span className="editor-caret ml-0.5 inline-block h-[1em] w-px translate-y-0.5 bg-current align-[-2px]" />
                          </span>
                        </span>
                        <span className="grid grid-cols-[2.75rem_1fr] items-baseline px-4 lg:grid-cols-[1.75rem_1fr] lg:px-2.5">
                          <span className="pr-3 text-right text-subtle tabular-nums lg:pr-2">
                            12
                          </span>
                          <span className="truncate">return total</span>
                        </span>
                      </span>
                      <span className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-t border-border bg-surface px-4 py-3">
                        <span className="col-start-1 row-start-1 text-xs text-subtle">
                          Composer
                        </span>
                        <span className="col-start-1 row-start-2 mt-0.5 text-sm leading-6">
                          Set the total first.
                        </span>
                        <span className="editor-apply col-start-2 row-span-2 row-start-1 inline-flex h-8 w-fit items-center rounded-md bg-fg px-3 text-xs font-medium text-bg">
                          Apply
                        </span>
                      </span>
                    </span>
                    <span className="flex h-8 items-center justify-between border-t border-border bg-surface px-4 text-xs text-subtle">
                      <span>You apply</span>
                      <span className="tabular-nums">Ln 11</span>
                    </span>
                  </span>
                </Link>
              </Reveal>
            </div>
          </div>
        </section>

        <PrivacyModes />

        <WorksWith />

        <AskStory />
        <ChecksStory />
        <EditorStory />
        <Vision />
        <AgentsStory />
        <AgentCheckStory />

        {showPricing && (
          <section className="border-t border-border" aria-labelledby="plans-heading">
            <div className="mx-auto max-w-6xl px-4 py-20 sm:px-5 sm:py-28">
              <Reveal>
                <h2
                  id="plans-heading"
                  className="text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em]"
                >
                  Plans
                </h2>
                <p className="mt-5 max-w-2xl text-lg text-muted">{PRICING_INTRO}</p>
              </Reveal>
              <Reveal delay={120} className="mt-10">
                <PricingTable checkoutOpen={checkoutOpen} />
              </Reveal>
            </div>
          </section>
        )}

        <section className="border-t border-border">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-5 sm:py-28">
            <Reveal>
              <h2 className="text-[clamp(2.6rem,5vw,4.25rem)] leading-[0.95] font-medium tracking-[-0.03em]">
                Questions
              </h2>
            </Reveal>
            <div className="mt-12 border-t border-border">
              {FAQ.map((item, i) => (
                <Reveal key={item.q} delay={60 + i * 50}>
                  <details className="group border-b border-border py-5">
                    <summary className="cursor-pointer list-none text-lg [&::-webkit-details-marker]:hidden">
                      <span className="flex items-center justify-between gap-4">
                        {item.q}
                        <span className="text-subtle group-open:hidden">+</span>
                      </span>
                    </summary>
                    <p className="mt-3 max-w-prose text-base leading-relaxed text-muted">
                      {item.a}
                    </p>
                  </details>
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
