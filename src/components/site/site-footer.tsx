import { Link } from "@tanstack/react-router";
import { ReportLink } from "@/components/ui/report-link";
import { showPricing } from "@/lib/billing/pricing-visible";
import { version } from "../../../package.json";

export function SiteFooter() {
  const columns: Array<{ title: string; links: Array<{ label: string; to: string }> }> = [
    {
      title: "Product",
      links: [
        { label: "Check a PR", to: "/check" },
        { label: "Open the editor", to: "/app" },
        { label: "Chat", to: "/chat" },
        { label: "Bot", to: "/bot" },
        ...(showPricing ? [{ label: "Pricing", to: "/pricing" }] : []),
      ],
    },
    {
      title: "Learn",
      links: [
        { label: "Docs", to: "/docs" },
        { label: "Benchmark", to: "/benchmark" },
        { label: "Proof", to: "/proof" },
        { label: "Changelog", to: "/changelog" },
      ],
    },
    {
      title: "Company",
      links: [
        { label: "Privacy", to: "/privacy" },
        { label: "Security", to: "/security" },
        { label: "Terms", to: "/terms" },
      ],
    },
  ];
  return (
    <footer className="border-t border-border">
      <div className="mx-auto max-w-6xl px-6 py-16 sm:px-8">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr]">
          <div>
            <p className="text-sm font-medium text-fg">Aperture</p>
            <p className="mt-3 max-w-xs text-sm leading-relaxed text-muted">
              Open-source checks for an agent's pull request.
            </p>
          </div>
          {columns.map((column) => (
            <nav key={column.title} aria-label={column.title} className="flex flex-col gap-3">
              <p className="text-sm text-subtle">{column.title}</p>
              {column.links.map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  className="inline-flex min-h-6 w-fit items-center text-sm text-fg hover:text-muted"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          ))}
        </div>
        <div className="mt-14 flex flex-col gap-4 border-t border-border pt-5 text-xs text-subtle sm:flex-row sm:items-center sm:justify-between">
          <span className="inline-flex items-center gap-2">
            Aperture · MIT
            <Link
              to="/changelog"
              className="inline-flex min-h-6 items-center font-mono hover:text-fg"
            >
              v{version}
              <span className="sr-only"> changelog</span>
            </Link>
          </span>
          <ReportLink className="inline-flex min-h-6 w-fit items-center hover:text-fg">
            Report a problem
          </ReportLink>
        </div>
      </div>
    </footer>
  );
}
