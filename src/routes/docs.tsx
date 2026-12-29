import { createFileRoute, Link } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { SitePage } from "@/components/site/site-page";
import { PageFrame } from "@/components/app/page-frame";
import { ACTION_USES } from "../../packages/agent-check/src/run-example.ts";

export const Route = createFileRoute("/docs")({
  head: () => pageHead("docs"),
  component: DocsPage,
});

const LOCAL = `git clone https://github.com/Hankaws/aperture.git
cd aperture
npm ci
npm run demo`;

function DocsPage() {
  return (
    <PageFrame>
      <main className={SitePage.main}>
        <div className={SitePage.prose}>
          <p className={SitePage.eyebrow}>Docs</p>
          <h1 className={SitePage.title}>Deterministic checks for an agent's pull request.</h1>
          <p className="mt-4 text-sm leading-relaxed text-pretty text-muted">
            Keep your editor. Add the check: on a pull request, in the editor, or from your own
            agent.
          </p>

          <h2 className="mt-12 text-lg font-medium tracking-tight">The editor</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Five checks, in the browser. The change parses, its imports resolve, the types hold, the
            page is not blank, and the tests pass. A red check leaves Apply off.
          </p>
          <p className="mt-3 text-sm">
            <a
              href="/#checks"
              className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
            >
              See the checks
            </a>
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">Agent Check</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            The same checks on a pull request, on your runner.
          </p>
          <pre
            tabIndex={0}
            className="mt-3 overflow-x-auto rounded-lg border border-border bg-surface p-4 font-mono text-xs leading-relaxed text-muted"
          >
            {`- uses: ${ACTION_USES}`}
          </pre>
          <p className="mt-3 text-sm">
            <Link
              to="/bot"
              search={{ tab: "check" }}
              className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
            >
              Add it to a repository
            </Link>
          </p>

          <h2 className="mt-10 text-lg font-medium tracking-tight">The bot</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            It opens a pull request only when nothing is red.
          </p>
          <p className="mt-3 text-sm">
            <Link
              to="/bot"
              className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
            >
              Ask it
            </Link>
          </p>

          <h2 className="mt-12 text-lg font-medium tracking-tight">Jump straight in</h2>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            On your computer. No key. Needs Node 22.6 or newer.
          </p>
          <pre
            tabIndex={0}
            className="mt-3 overflow-x-auto rounded-lg border border-border bg-surface p-4 font-mono text-xs leading-relaxed text-muted"
          >
            {LOCAL}
          </pre>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Open localhost:8080/app. Click Fix the off-by-one in listTasks, then Build it. The run
            is a recording. It calls no model.
          </p>
          <p className="mt-6 text-sm leading-relaxed text-muted">On a pull request.</p>
          <pre
            tabIndex={0}
            className="mt-3 overflow-x-auto rounded-lg border border-border bg-surface p-4 font-mono text-xs leading-relaxed text-muted"
          >
            {`- uses: ${ACTION_USES}`}
          </pre>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            It compares the change with the base. The tests use the packages you install.
          </p>

          <h2 className="mt-12 text-lg font-medium tracking-tight">Also</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-muted">
            <li>
              <Link
                to="/benchmark"
                className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
              >
                Benchmark
              </Link>
              . What the checks caught, and what they missed.
            </li>
            <li>
              <Link
                to="/bot"
                search={{ tab: "agents" }}
                className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
              >
                Connecting an agent
              </Link>
              . Claude Code, Cursor, or Grok Bot asks for the same checks.
            </li>
            <li>
              <Link
                to="/security"
                className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
              >
                Security
              </Link>
              . What the checks are allowed to reach.
            </li>
            <li>
              <Link
                to="/changelog"
                className="text-fg underline decoration-subtle underline-offset-2 hover:decoration-fg"
              >
                Changelog
              </Link>
              . What changed.
            </li>
          </ul>
        </div>
      </main>
    </PageFrame>
  );
}
