import { Link } from "@tanstack/react-router";
import { SitePage } from "@/components/site/site-page";
import { SiteShell } from "@/components/site/site-shell";
import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

/** Any address with no page: the site's own bar and a way back, not a bare "Not Found". */
export function NotFound() {
  return (
    <SiteShell className="flex min-h-dvh flex-col bg-bg text-fg">
      <main className={SitePage.main + " flex-1"}>
        <p className={SitePage.eyebrow}>404</p>
        <h1 className={SitePage.title}>There is no page here.</h1>
        <p className="mt-5 max-w-prose text-lg text-pretty text-muted">
          The address may have a typo, or the page may have moved. These are the places that exist.
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-3">
          <Link to="/app" className={cn(buttonVariants({ size: "md" }))}>
            Open the editor
          </Link>
          <Link to="/" className={cn(buttonVariants({ variant: "outline", size: "md" }))}>
            Home
          </Link>
        </div>
        <ul className="mt-10 flex flex-wrap gap-x-6 gap-y-2 text-base">
          <li>
            <Link to="/benchmark" className="text-fg underline underline-offset-2">
              Benchmark
            </Link>
          </li>
          <li>
            <Link to="/proof" className="text-fg underline underline-offset-2">
              Proof
            </Link>
          </li>
          <li>
            <Link to="/bot" className="text-fg underline underline-offset-2">
              Bot
            </Link>
          </li>
          <li>
            <Link to="/changelog" className="text-fg underline underline-offset-2">
              Changelog
            </Link>
          </li>
          <li>
            <Link to="/privacy" className="text-fg underline underline-offset-2">
              Privacy
            </Link>
          </li>
        </ul>
      </main>
    </SiteShell>
  );
}
