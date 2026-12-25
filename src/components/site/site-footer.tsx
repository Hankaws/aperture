import { Link } from "@tanstack/react-router";
import { ReportLink } from "@/components/ui/report-link";
import { showPricing } from "@/lib/billing/pricing-visible";
import { version } from "../../../package.json";

export function SiteFooter() {
  return (
    <footer className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 text-sm text-muted sm:flex-row sm:items-center sm:justify-between">
        <span className="inline-flex items-center gap-2">
          Aperture · MIT
          <Link
            to="/changelog"
            className="inline-flex min-h-6 items-center font-mono text-xs hover:text-fg"
          >
            v{version}
            <span className="sr-only"> changelog</span>
          </Link>
        </span>
        <nav className="flex flex-wrap gap-x-5 gap-y-2">
          <Link
            to="/editor"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Editor
          </Link>
          <Link
            to="/benchmark"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Benchmark
          </Link>
          <Link
            to="/proof"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Proof
          </Link>
          <Link
            to="/bot"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Bot
          </Link>
          <Link
            to="/bot"
            search={{ tab: "check" }}
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Agent Check
          </Link>
          <Link
            to="/bot"
            search={{ tab: "agents" }}
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Agents
          </Link>
          <Link
            to="/docs"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Docs
          </Link>
          <Link
            to="/privacy"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Privacy
          </Link>
          <Link
            to="/security"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Security
          </Link>
          <Link
            to="/changelog"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Changelog
          </Link>
          <Link
            to="/terms"
            className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
          >
            Terms
          </Link>
          {showPricing && (
            <Link
              to="/pricing"
              className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg"
            >
              Pricing
            </Link>
          )}
          <ReportLink className="inline-flex min-h-6 min-w-6 items-center justify-center hover:text-fg">
            Report a problem
          </ReportLink>
        </nav>
      </div>
    </footer>
  );
}
