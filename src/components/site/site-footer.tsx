import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ApertureMark } from "@/components/ide/logo";
import { ReportLink } from "@/components/ui/report-link";
import { showPricing } from "@/lib/billing/pricing-visible";
import { version } from "../../../package.json";

const REPO = "https://github.com/Hankaws/aperture";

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
      <div className="mx-auto grid max-w-6xl gap-10 px-5 pb-10 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_1fr_1fr_1fr]">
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
          <Link to="/privacy" className={item}>
            Privacy
          </Link>
          <Link to="/terms" className={item}>
            Terms
          </Link>
          <ReportLink className={item}>Report a problem</ReportLink>
        </Column>
      </div>
      <div className="mx-auto max-w-6xl px-5">
        <span className="block h-px w-8 bg-fg/70" />
      </div>
      <div className="mx-auto flex max-w-6xl flex-col gap-3 px-5 py-5 text-xs text-subtle sm:flex-row sm:items-center sm:justify-between">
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
        <a href={REPO} className="w-fit hover:text-fg" target="_blank" rel="noreferrer">
          GitHub
        </a>
      </div>
    </footer>
  );
}
