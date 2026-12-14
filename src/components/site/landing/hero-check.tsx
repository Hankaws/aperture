import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { RecentLine } from "@/components/site/recent-checks";
import { Button } from "@/components/ui/button";
import { parsePullLink, pullLinkPath } from "@/lib/github/pull-link";
import { readRecent, type Recent } from "@/lib/github/recent-checks";

/** The red example on Check a PR: one tap, no link to paste. */
const SEE_ONE = "Julieisbaka/Tagline/43";
/** Recent checks shown here; the rest are on Check a PR. */
const HERO_RECENT = 2;

/**
 * The shortest way to a first result: paste a link someone sent, or open one
 * check that is already done. The check page does the reading.
 */
export function HeroCheck() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Checks made in this browser, read once it is in the browser: someone coming back checks
  // their own again in one tap instead of the example.
  const [recent, setRecent] = useState<Recent[]>([]);
  useEffect(() => setRecent(readRecent()), []);
  return (
    <div className="mt-8 w-full max-w-2xl rounded-2xl border border-border bg-surface p-4 shadow-[var(--shadow-float)] sm:p-5">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        data-hero-check
        onSubmit={(event) => {
          event.preventDefault();
          const link = parsePullLink(text);
          if (!link) {
            setError("That isn't a link to a change. Paste one like https://github.com/owner/repo/pull/12.");
            return;
          }
          void navigate({ to: "/check", search: { pr: pullLinkPath(link) } });
        }}
      >
        <label htmlFor="hero-pull-link" className="sr-only">
          Link someone sent you
        </label>
        <input
          id="hero-pull-link"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setError(null);
          }}
          placeholder="Paste the link someone sent you"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "hero-pull-link-error" : undefined}
          className="h-12 w-full min-w-0 rounded-lg border border-border bg-bg px-3 text-base text-fg placeholder:text-subtle focus:border-fg/30 focus:outline-none sm:flex-1"
        />
        <Button type="submit" size="lg" className="h-12 px-5" disabled={!text.trim()}>
          Check it
        </Button>
        {error && (
          <p id="hero-pull-link-error" role="alert" className="text-sm text-danger sm:basis-full">
            {error}
          </p>
        )}
      </form>
      {recent.length > 0 ? (
        <section className="mt-3" aria-labelledby="hero-recent" data-hero-recent>
          <div className="flex items-center justify-between gap-3">
            <h2 id="hero-recent" className="text-xs font-medium tracking-wide text-subtle uppercase">
              Check again
            </h2>
            {recent.length > HERO_RECENT && (
              <Link to="/check" className="min-h-8 content-center rounded-md px-2 text-xs text-subtle hover:text-fg">
                All {recent.length}
              </Link>
            )}
          </div>
          <ul className="mt-1.5 divide-y divide-border rounded-lg border border-border bg-bg">
            {recent.slice(0, HERO_RECENT).map((item) => (
              <li key={item.pr}>
                <Link
                  to="/check"
                  search={{ pr: item.pr }}
                  className="flex min-h-12 items-center gap-3 px-3 py-2 text-left hover:bg-elevated"
                  data-recent={item.pr}
                >
                  <RecentLine item={item} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <Link
          to="/check"
          search={{ pr: SEE_ONE }}
          className="mt-3 flex min-h-12 items-center justify-between rounded-lg border border-border bg-bg px-3 text-base text-fg hover:bg-elevated"
        >
          See one an agent got wrong
          <span aria-hidden>→</span>
        </Link>
      )}
    </div>
  );
}