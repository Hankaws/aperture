import { useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ApertureMark } from "@/components/ide/logo";
import { ReportLink } from "@/components/ui/report-link";
import { showPricing } from "@/lib/billing/pricing-visible";
import { version } from "../../../package.json";

const REPO = "https://github.com/Hankaws/aperture";

let starsPromise: Promise<number | null> | null = null;
let starsResolved: number | null | undefined;

function loadRepoStars(): Promise<number | null> {
  if (starsResolved !== undefined) return Promise.resolve(starsResolved);
  if (!starsPromise) {
    starsPromise = fetch("/api/stars")
      .then((res) => (res.ok ? (res.json() as Promise<{ stars?: unknown }>) : null))
      .then((data) => {
        const n = data?.stars;
        const valid = typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
        starsResolved = valid;
        return valid;
      })
      .catch(() => {
        starsResolved = null;
        return null;
      });
  }
  return starsPromise;
}

/** A shallow dotted curve, the same idea as a product site's horizon. Static, so it costs nothing to pause. */
const HORIZON = Array.from({ length: 18 }, (_, row) => {
  const count = 72;
  return Array.from({ length: count }, (_, col) => {
    const across = col / (count - 1);
    const down = row / 17;
    const arch = Math.sin(across * Math.PI) ** 0.85;
    return {
      x: across * 1200,
      y: 188 - arch * (96 - row * 2) - (1 - down) * 6,
      o: (0.18 + down * 0.62) * (0.35 + arch * 0.65),
    };
  });
}).flat();

function Column({ title, children }: { title: string; children: ReactNode }) {
  return (
    <nav aria-label={title} className="flex flex-col">
      <p className="text-sm font-medium text-fg">{title}</p>
      <div className="mt-3 flex flex-col gap-1 text-sm text-muted">{children}</div>
    </nav>
  );
}

const item = "inline-flex min-h-8 w-fit items-center hover:text-fg";

export function SiteFooter() {
  const [stars, setStars] = useState<number | null>(() => starsResolved ?? null);

  useEffect(() => {
    let alive = true;
    void loadRepoStars().then((n) => {
      if (alive && n !== null) setStars(n);
    });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <footer className="border-t border-border">
      <div aria-hidden className="pointer-events-none h-32 overflow-hidden sm:h-44">
        <svg
          viewBox="0 0 1200 200"
          preserveAspectRatio="xMidYMax slice"
          className="h-full w-full text-subtle"
        >
          {HORIZON.map((dot, i) => (
            <circle key={i} cx={dot.x} cy={dot.y} r="1.15" fill="currentColor" opacity={dot.o} />
          ))}
        </svg>
      </div>
      <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-10 sm:px-5 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_1fr_1fr_1fr]">
        <div>
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-sm font-medium tracking-tight"
          >
            <ApertureMark className="size-4" />
            Aperture
          </Link>
          <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted">
            Open-source checks for an agent's pull request, before you merge.
          </p>
          <a
            href={REPO}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4.5 inline-flex h-8 w-fit items-center gap-2 rounded-full border border-border bg-surface pr-3 pl-2.5 text-xs leading-none whitespace-nowrap text-fg/85 shadow-[inset_0_1px_0_color-mix(in_oklch,var(--color-fg)_4%,transparent)] transition-colors hover:border-fg/25 hover:text-fg focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
          >
            <svg
              viewBox="0 0 16 16"
              width="15"
              height="15"
              aria-hidden="true"
              fill="currentColor"
              className="shrink-0 text-fg"
            >
              <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.94.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
            </svg>
            <span className="font-mono text-xs">Hankaws/aperture</span>
            <span className="sr-only"> on GitHub,</span>
            <span className="h-3.5 w-px bg-border" aria-hidden="true" />
            <span className="inline-flex items-center gap-1.5 font-mono text-xs tracking-[0.06em] text-muted">
              <span
                className="size-1.5 rounded-full bg-ok shadow-[0_0_0_3px_color-mix(in_oklch,var(--color-ok)_15%,transparent)]"
                aria-hidden="true"
              />
              MIT<span className="sr-only"> license</span>
            </span>
            {stars !== null && (
              <>
                <span className="h-3.5 w-px bg-border" aria-hidden="true" />
                <span className="inline-flex items-center gap-1 font-mono text-xs tabular-nums">
                  <svg
                    viewBox="0 0 16 16"
                    width="12"
                    height="12"
                    aria-hidden="true"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.3"
                    strokeLinejoin="round"
                    className="shrink-0 text-muted"
                  >
                    <path d="M8 1.6l1.95 4.02 4.4.6-3.2 3.08.78 4.38L8 11.6l-3.93 2.08.78-4.38-3.2-3.08 4.4-.6z" />
                  </svg>
                  <span>
                    {stars.toLocaleString()}
                    <span className="sr-only"> stars</span>
                  </span>
                </span>
              </>
            )}
          </a>
        </div>
        <Column title="Product">
          <Link to="/app" className={item}>
            Editor
          </Link>
          <Link to="/chat" className={item}>
            Chat
          </Link>
          <Link to="/bot" className={item}>
            Bot
          </Link>
          <Link to="/benchmark" className={item}>
            Benchmark
          </Link>
          {showPricing && (
            <Link to="/pricing" className={item}>
              Pricing
            </Link>
          )}
        </Column>
        <Column title="Developers">
          <Link to="/docs" className={item}>
            Docs
          </Link>
          <Link to="/changelog" className={item}>
            Changelog
          </Link>
          <Link to="/security" className={item}>
            Security
          </Link>
          <a href={REPO} className={item} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </Column>
        <Column title="Company">
          <Link to="/about" className={item}>
            About
          </Link>
          <Link to="/privacy" className={item}>
            Privacy
          </Link>
          <Link to="/terms" className={item}>
            Terms
          </Link>
          <ReportLink className={item}>Report a problem</ReportLink>
        </Column>
      </div>
      <div className="mx-auto max-w-6xl px-4 sm:px-5">
        <span className="block h-px w-8 bg-fg/70" />
      </div>
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-5 sm:px-5 text-xs text-subtle sm:flex-row sm:items-center sm:justify-between">
        <nav className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span>© {new Date().getFullYear()} Aperture · MIT</span>
          <Link
            to="/changelog"
            className="inline-flex min-h-6 items-center font-mono hover:text-fg"
          >
            v{version}
            <span className="sr-only"> changelog</span>
          </Link>
          <Link to="/privacy" className="hover:text-fg">
            Privacy
          </Link>
          <Link to="/terms" className="hover:text-fg">
            Terms
          </Link>
          <Link to="/security" className="hover:text-fg">
            Security
          </Link>
        </nav>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link
            to="/about"
            className="inline-flex min-h-6 w-fit items-center text-muted hover:text-fg focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            Built in the open by Witchayut Samnakhon
          </Link>
          <a href={REPO} className="w-fit hover:text-fg" target="_blank" rel="noreferrer">
            GitHub
          </a>
        </div>
      </div>
    </footer>
  );
}
