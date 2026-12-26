import { Link } from "@tanstack/react-router";
import { ReportLink } from "@/components/ui/report-link";
import { showPricing } from "@/lib/billing/pricing-visible";
import { version } from "../../../package.json";

export function SiteFooter() {
  const product = [
    { label: "Editor", to: "/app" as const },
    { label: "Benchmark", to: "/benchmark" as const },
    { label: "Bot", to: "/bot" as const },
    { label: "Docs", to: "/docs" as const },
    { label: "Changelog", to: "/changelog" as const },
  ];
  return (
    <footer className="border-t border-border">
      <div className="mx-auto max-w-6xl px-5 py-12">
        <div className="flex flex-col gap-10 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <p className="text-sm font-medium text-fg">Aperture</p>
            <p className="mt-2 max-w-xs text-sm text-muted">
              Open-source checks for an agent's pull request.
            </p>
          </div>
          <nav className="flex flex-wrap gap-x-8 gap-y-2 text-sm text-muted" aria-label="Site">
            {product.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="inline-flex min-h-6 items-center hover:text-fg"
              >
                {item.label}
              </Link>
            ))}
            {showPricing && (
              <Link to="/pricing" className="inline-flex min-h-6 items-center hover:text-fg">
                Pricing
              </Link>
            )}
          </nav>
        </div>
        <div className="mt-10 flex flex-col gap-3 border-t border-border pt-4 text-xs text-subtle sm:flex-row sm:items-center sm:justify-between">
          <span className="inline-flex items-center gap-2">
            MIT
            <Link
              to="/changelog"
              className="inline-flex min-h-6 items-center font-mono hover:text-fg"
            >
              v{version}
              <span className="sr-only"> changelog</span>
            </Link>
          </span>
          <nav className="flex flex-wrap gap-x-5 gap-y-2" aria-label="Legal">
            <Link to="/privacy" className="inline-flex min-h-6 items-center hover:text-fg">
              Privacy
            </Link>
            <Link to="/security" className="inline-flex min-h-6 items-center hover:text-fg">
              Security
            </Link>
            <Link to="/terms" className="inline-flex min-h-6 items-center hover:text-fg">
              Terms
            </Link>
            <ReportLink className="inline-flex min-h-6 items-center hover:text-fg">
              Report a problem
            </ReportLink>
          </nav>
        </div>
      </div>
    </footer>
  );
}
