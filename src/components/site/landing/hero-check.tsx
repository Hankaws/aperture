import { useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { parsePullLink, pullLinkPath } from "@/lib/github/pull-link";

/** The red example on Check a PR: one tap, no link to paste. */
const SEE_ONE = "Julieisbaka/Tagline/43";

/**
 * The shortest way to a first result: paste a link someone sent, or open one
 * check that is already done. The check page does the reading.
 */
export function HeroCheck() {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="mt-6 w-full max-w-2xl">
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
          className="h-11 w-full min-w-0 rounded-lg border border-border bg-elevated px-3 text-sm text-fg placeholder:text-subtle focus:border-accent/60 focus:outline-none sm:flex-1"
        />
        <Button type="submit" size="lg" className="h-11" disabled={!text.trim()}>
          Check it
        </Button>
        {error && (
          <p id="hero-pull-link-error" role="alert" className="text-sm text-danger sm:basis-full">
            {error}
          </p>
        )}
      </form>
      <Link to="/check" search={{ pr: SEE_ONE }} className="mt-3 inline-flex min-h-11 items-center text-base text-fg">
        See one an agent got wrong →
      </Link>
    </div>
  );
}