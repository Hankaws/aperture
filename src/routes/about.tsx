import type { ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SiteNav } from "@/components/site/site-nav";
import { SiteFooter } from "@/components/site/site-footer";
import { Reveal } from "@/components/site/landing/reveal";

export const Route = createFileRoute("/about")({
  head: () => pageHead("about"),
  component: AboutPage,
});

const REPO = "https://github.com/Hankaws/aperture";

const label = "text-xs font-medium tracking-[0.16em] text-muted uppercase";
const card = "rounded-3xl bg-surface p-6 sm:p-10";
const focusRing = "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";
const focus = `rounded-sm ${focusRing}`;
const textLink = `inline-flex min-h-8 items-center gap-1.5 text-sm text-fg underline-offset-4 hover:underline ${focus}`;

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      {children}
    </svg>
  );
}

const PRINCIPLES = [
  {
    title: "Deterministic",
    body: "There is no model in the check. The same change gets the same result, and the report says what could not be checked.",
    icon: (
      <>
        <path d="M12 3 4.5 6v5.5c0 4.6 3.1 7.8 7.5 9.5 4.4-1.7 7.5-4.9 7.5-9.5V6L12 3Z" />
        <path d="m8.75 12 2.25 2.25 4.25-4.5" />
      </>
    ),
  },
  {
    title: "Open-source",
    body: "Aperture is released under the MIT license. You can inspect every check, run it yourself, and change it.",
    icon: (
      <>
        <path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14" />
      </>
    ),
  },
  {
    title: "Fast and local-first",
    body: "Run the checks in CI, in the editor, or through MCP before a change is applied.",
    icon: <path d="M13 2.5 5 13.5h6l-1 8 9-11.5h-6V2.5Z" />,
  },
  {
    title: "Built for real PRs",
    body: "Paste a pull request link or add a GitHub Action. Aperture marks the failing line and leaves the decision to merge with you.",
    icon: (
      <>
        <circle cx="6" cy="5" r="2.5" />
        <circle cx="6" cy="19" r="2.5" />
        <circle cx="18" cy="19" r="2.5" />
        <path d="M6 7.5v9M18 16.5V9a3 3 0 0 0-3-3h-4m3-3-3 3 3 3" />
      </>
    ),
  },
] as const;

const FACTS = [
  { value: "0", title: "Model calls per check", note: "No second model guessing" },
  { value: "6", title: "Deterministic checks", note: "File, imports, types, page, tests, secrets" },
  { value: "MIT", title: "Open-source license", note: "Inspect, run locally, or self-host" },
] as const;

function ExternalLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={textLink}>
      {children}
      <span aria-hidden="true">↗</span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

function FounderLink({
  href,
  children,
  icon,
}: {
  href: string;
  children: string;
  icon: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`flex min-h-11 w-full items-center gap-3 border border-border bg-elevated px-4 py-2 text-sm text-fg shadow-[inset_0_1px_0_color-mix(in_oklch,var(--color-fg)_5%,transparent)] transition-colors hover:border-fg/30 hover:bg-border/60 active:bg-border motion-reduce:transition-none !rounded-full ${focusRing}`}
    >
      <span className="text-muted">{icon}</span>
      <span className="min-w-0 flex-1">{children}</span>
      <span aria-hidden="true" className="text-muted">
        ↗
      </span>
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

const X_PATH =
  "M18.9 1.15h3.68l-8.04 9.19L24 22.85h-7.4l-5.8-7.59-6.64 7.59H.47l8.6-9.83L0 1.15h7.59l5.25 6.94 6.06-6.94Zm-1.29 19.5h2.04L6.48 3.24H4.3l13.31 17.41Z";
const GITHUB_PATH =
  "M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.94.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z";

function SvgBrand({ d }: { d: string }) {
  return (
    <svg
      viewBox={d === X_PATH ? "0 0 24 24" : "0 0 16 16"}
      width="16"
      height="16"
      fill="currentColor"
      aria-hidden="true"
      focusable="false"
      className="shrink-0"
    >
      <path d={d} />
    </svg>
  );
}

function AboutPage() {
  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav />
      <main className="relative isolate mx-auto max-w-6xl px-4 pt-10 pb-16 sm:px-5 sm:pt-12 sm:pb-24">
        <div className="mo-hero-glow" aria-hidden="true" />
        <section aria-labelledby="about-heading" className="pb-8">
          <p className={label}>About</p>
          <h1
            id="about-heading"
            className="mt-3 text-[clamp(2.75rem,5vw,4rem)] leading-[0.98] font-medium tracking-[-0.035em] text-balance"
          >
            About Aperture
          </h1>
          <p className="mt-4 text-lg leading-relaxed text-pretty text-muted sm:text-xl">
            AI agents write code fast. Aperture runs deterministic checks, with no model, to catch
            what they miss before you merge.
          </p>
        </section>

        <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Reveal immediate card className={card}>
            <section aria-labelledby="why-heading" className="flex h-full flex-col">
              <h2 id="why-heading" className={label}>
                Why I built Aperture
              </h2>
              <p className="mt-5 text-3xl leading-tight font-medium tracking-[-0.03em] text-balance sm:text-4xl">
                A second guess is not a check.
              </p>
              <div className="mt-5 max-w-[60ch] space-y-4 text-base leading-relaxed text-pretty text-muted sm:text-[1.0625rem] sm:leading-7">
                <p>
                  AI coding agents write changes fast. A diff can look completely reasonable and
                  still hide a broken import, a type error, a blank page, or a leaked secret.
                </p>
                <p>
                  Asking another model to review the first one still leaves you guessing. I built
                  Aperture to run a deterministic program with no model in it, showing you the exact
                  line that failed and what it could not check before you merge.
                </p>
              </div>
              <div className="mt-auto pt-7">
                <p className="border-t border-border pt-5 text-sm font-medium text-fg">
                  — Witchayut Samnakhon
                </p>
              </div>
            </section>
          </Reveal>

          <Reveal
            immediate
            card
            delay={110}
            className="rounded-3xl bg-surface p-6 sm:py-8 lg:self-start"
          >
            <section aria-labelledby="founder-heading" className="flex h-full flex-col gap-4">
              <h2 id="founder-heading" className={label}>
                Founder
              </h2>
              <div className="flex items-center gap-3.5">
                <img
                  src="/founder-witchayut.jpg"
                  alt="Witchayut Samnakhon"
                  width={64}
                  height={64}
                  decoding="async"
                  className="size-16 shrink-0 rounded-2xl border border-fg/15 object-cover"
                />
                <div className="min-w-0">
                  <p className="text-lg leading-tight font-medium tracking-[-0.02em] break-words">
                    Witchayut Samnakhon
                  </p>
                  <p className="mt-1.5 text-sm text-muted">Founder · Norway</p>
                </div>
              </div>
              <p className="text-[0.8125rem] leading-relaxed text-muted">
                Building Aperture in the open under the MIT license.
              </p>
              <div className="flex flex-col gap-2">
                <FounderLink href="https://github.com/Hankaws" icon={<SvgBrand d={GITHUB_PATH} />}>
                  GitHub · @Hankaws
                </FounderLink>
                <FounderLink
                  href={REPO}
                  icon={
                    <Icon>
                      <path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5v-15Z" />
                      <path d="M5 19.5A1.5 1.5 0 0 0 6.5 21H19v-3M9 7h6" />
                    </Icon>
                  }
                >
                  Hankaws/aperture
                </FounderLink>
                <FounderLink href="https://x.com/Hankaws" icon={<SvgBrand d={X_PATH} />}>
                  X · @Hankaws
                </FounderLink>
              </div>
            </section>
          </Reveal>
        </div>

        <Reveal immediate card delay={180} className="mt-4 rounded-3xl bg-surface">
          <section
            aria-label="Aperture at a glance"
            className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.3fr)_minmax(0,0.85fr)_minmax(0,1fr)]"
          >
            {FACTS.map((fact, i) => (
              <div
                key={fact.title}
                className={`flex flex-col justify-start min-w-0 p-4 sm:p-6 lg:px-7 ${i === 1 ? "border-l border-border" : ""} ${i === 2 ? "border-t border-border lg:border-t-0 lg:border-l" : ""}`}
              >
                <p className="flex h-10 items-center text-3xl leading-none font-medium tracking-[-0.03em] tabular-nums">
                  {fact.value}
                </p>
                <p className="mt-2 text-sm font-medium text-fg">{fact.title}</p>
                <p className="mt-1 text-xs leading-relaxed text-balance text-muted">{fact.note}</p>
              </div>
            ))}
            <div className="flex flex-col justify-start min-w-0 border-t border-l border-border p-4 sm:p-6 lg:border-t-0 lg:px-7">
              <Link
                to="/benchmark"
                className={`flex w-fit items-center gap-1.5 text-lg leading-none font-medium tracking-[-0.03em] text-fg underline-offset-4 hover:underline min-[360px]:text-xl sm:text-[1.65rem] min-h-10 ${focus}`}
              >
                Benchmark <span aria-hidden="true">→</span>
              </Link>
              <p className="mt-2 text-sm font-medium text-fg">Public eval results</p>
              <p className="mt-1 text-xs leading-relaxed text-balance text-muted">
                Real cases and catch rate
              </p>
            </div>
          </section>
        </Reveal>

        <section aria-labelledby="principles-heading" className="mt-14 sm:mt-16">
          <Reveal>
            <h2 id="principles-heading" className={label}>
              Principles
            </h2>
          </Reveal>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {PRINCIPLES.map((principle, i) => (
              <Reveal
                key={principle.title}
                card
                delay={i * 70}
                className="rounded-3xl bg-surface p-6 sm:p-7"
              >
                <div className="flex items-center gap-3">
                  <span className="flex size-9 items-center justify-center rounded-xl border border-border bg-elevated text-fg">
                    <Icon>{principle.icon}</Icon>
                  </span>
                  <p className="font-mono text-xs text-muted" aria-hidden="true">
                    0{i + 1}
                  </p>
                </div>
                <h3 className="mt-5 text-lg font-medium tracking-tight">{principle.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-muted">{principle.body}</p>
              </Reveal>
            ))}
          </div>
        </section>

        <Reveal card className={`mt-4 ${card}`}>
          <section
            aria-labelledby="contact-heading"
            className="grid gap-8 md:grid-cols-[minmax(0,1fr)_auto] md:items-end"
          >
            <div>
              <h2 id="contact-heading" className={label}>
                Reach out or contribute
              </h2>
              <p className="mt-5 max-w-xl text-2xl leading-snug font-medium tracking-[-0.02em] text-pretty">
                Found a missed bug, or want to improve a check?
              </p>
              <p className="mt-3 max-w-xl text-base leading-relaxed text-muted">
                Open an issue on GitHub or write to @Hankaws on X.
              </p>
              <div className="mt-5 flex flex-wrap gap-x-5 gap-y-1">
                <ExternalLink href={`${REPO}/issues`}>GitHub Issues</ExternalLink>
                <ExternalLink href="https://x.com/Hankaws">@Hankaws on X</ExternalLink>
                <ExternalLink href={`${REPO}/blob/main/CONTRIBUTING.md`}>
                  Contributing guide
                </ExternalLink>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-3 md:flex-col md:items-stretch">
              <Link
                to="/app"
                className={`inline-flex h-11 items-center justify-center bg-fg px-5 text-sm font-medium text-bg hover:bg-fg/90 !rounded-full ${focusRing}`}
              >
                Open the editor
              </Link>
              <Link
                to="/docs"
                className={`inline-flex h-11 items-center justify-center bg-elevated px-5 text-sm text-fg hover:bg-border !rounded-full ${focusRing}`}
              >
                Read the docs
              </Link>
            </div>
          </section>
        </Reveal>
      </main>
      <SiteFooter />
    </div>
  );
}
