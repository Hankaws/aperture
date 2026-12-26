import { useEffect, useState } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { outcomeMessage, type ConnectOutcome } from "@/lib/github/oauth";
import { cn } from "@/lib/utils";
import { pageHead } from "@/lib/page-head";
import { PageFrame } from "@/components/app/page-frame";
import { PullCheck } from "@/components/site/pull-check";
import { takeCheckReturn } from "@/lib/workspace/project";
import { countOnce } from "@/lib/count-once";

const OUTCOMES: readonly ConnectOutcome[] = ["connected", "denied", "failed", "unavailable"];

/** Check anyone's public pull request from its link; the address (`?pr=owner/repo/12`) is the result's link to share. */
export const Route = createFileRoute("/check")({
  validateSearch: (
    search: Record<string, unknown>,
  ): { pr?: string; github?: ConnectOutcome; example?: true; from?: "share" } => ({
    ...(typeof search.pr === "string" && search.pr.trim()
      ? { pr: search.pr.trim().slice(0, 300) }
      : {}),
    // Back from Connect with GitHub (`/api/github/callback`), when the check offered it.
    ...(OUTCOMES.includes(search.github as ConnectOutcome)
      ? { github: search.github as ConnectOutcome }
      : {}),
    // From the home page's glance at a result: "What a result looks like", opened.
    ...(search.example === 1 || search.example === "1" || search.example === true
      ? { example: true as const }
      : {}),
    // A result's link someone passed on (copied, posted, or in a pull request comment).
    ...(search.from === "share" ? { from: "share" as const } : {}),
  }),
  head: () => pageHead("check"),
  component: CheckPage,
});

function CheckPage() {
  const { pr, github, example, from } = Route.useSearch();
  const navigate = useNavigate();
  // Opened from a link passed on: counted once in this tab, and the address goes back to the
  // result's own link, so copying it on is not a second count.
  useEffect(() => {
    if (from !== "share") return;
    countOnce("shared-opened");
    void navigate({ to: "/check", search: pr ? { pr } : {}, replace: true });
  }, [from, pr, navigate]);
  // Said once; the address goes back to the result's own link, the one to share.
  const [outcome] = useState(() => outcomeMessage(github));
  useEffect(() => {
    if (github) void navigate({ to: "/check", search: pr ? { pr } : {}, replace: true });
  }, [github, pr, navigate]);
  useEffect(() => {
    if (pr) return;
    const back = takeCheckReturn();
    if (back) void navigate({ to: "/check", search: { pr: back }, replace: true });
  }, [pr, navigate]);
  return (
    <PageFrame>
      <main className="px-4 py-12 sm:px-6">
        <div className="mx-auto max-w-3xl text-center">
          <p className="text-xs font-medium tracking-[0.16em] text-subtle uppercase">
            Check a pull request
          </p>
          <h1 className="mt-4 text-3xl font-medium tracking-tight text-balance sm:text-5xl">
            What did the agent get wrong?
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-pretty text-muted">
            Paste any public pull request. Deterministic checks say what the agent got wrong,
            including tests weakened to get a pass, and what could not be checked. No sign-in,
            nothing to install.
          </p>
        </div>
        {outcome && (
          <p
            role="status"
            className={cn(
              "mx-auto mt-6 max-w-3xl rounded-lg border px-3 py-2 text-sm",
              outcome.ok ? "border-ok/30 bg-ok/10 text-ok" : "border-border bg-surface text-muted",
            )}
            data-github-outcome
          >
            {/* Its own sentence about a token goes: here it links to where a token goes. */}
            {outcome.ok
              ? outcome.text
              : outcome.text.replace(
                  /(,\s*or paste a token instead|\.\s*Paste a token instead)\.$/i,
                  ".",
                )}
            {!outcome.ok && (
              <>
                {" "}
                You can also paste a token in{" "}
                <Link
                  to="/settings"
                  search={{ tab: "models" }}
                  className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
                >
                  Settings
                </Link>
                .
              </>
            )}
          </p>
        )}
        <div className="mt-8">
          <PullCheck pr={pr} example={example} />
        </div>
      </main>
    </PageFrame>
  );
}
