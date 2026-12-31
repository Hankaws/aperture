import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { buttonVariants } from "@/components/ui/button-variants";
import { CopyBlock } from "@/components/site/copy-block";
import { summary as bench } from "@/lib/bench/results.json";
import { AGENT_STOPS } from "@/lib/mcp-server/example";
import { cn } from "@/lib/utils";
import { agentCheckWorkflow } from "@/lib/github/agent-check-workflow";
import { ACTION_REPO, RUN_EXAMPLE } from "../../../packages/agent-check/src/run-example.ts";

const WORKFLOW = agentCheckWorkflow();

const BADGE =
  "[![Checked by Aperture Agent Check](https://img.shields.io/badge/checked%20by-Aperture%20Agent%20Check-7c3aed)](https://aperturesais.grok.me/bot?tab=check)";

const CHECKS = [
  ["Parses", "Every changed file parses."],
  [
    "Imports resolve",
    "import, export … from and require() point at files that exist and packages in package.json, including in files that imported something the change deleted.",
  ],
  [
    "Types",
    "The real TypeScript compiler with your installed packages' types, before and after the change: only errors the change brings in are red, in the files it changed and in the files that use them.",
  ],
  [
    "Tests",
    "Skipping, deleting, narrowing or cutting short the tests is red even when what is left passes. Your own test script also runs on the runner. A failure the base already had is reported as one, not blamed on the change.",
  ],
] as const;

const INPUTS: Array<[name: string, fallback: string, what: string]> = [
  [
    "run-tests",
    "true",
    "Run npm run <test-script>. Install dependencies in an earlier step: declared packages that are not installed, or an install that did not finish, make Tests amber, and red when the change edits what gets installed.",
  ],
  ["test-script", "test", "The package.json script that runs the tests."],
  [
    "test-command",
    "detected",
    "A shell command that runs the tests, such as pnpm -r test. Also tests.command in .aperture/checks.json. Unset: the root test script with the project's package manager, then turbo, nx or workspaces, then uv, tox or pytest, then cargo test --workspace, then go test ./....",
  ],
  [
    "test-directory",
    "the project's folder",
    "The folder the tests run in, inside the project. Also tests.directory in .aperture/checks.json.",
  ],
  [
    "timeout-minutes",
    "10",
    "How long one test run may take. A run that does not finish is amber, and red only when the base finishes in that time.",
  ],
  ["fail-on", "red", "red fails the step when a check is red; never only reports."],
  ["base", "the pull request's base", "Branch, tag or commit to compare against."],
  ["working-directory", "the repository root", "The project's folder in a monorepo."],
  [
    "baseline",
    "recompute",
    "cache stores the base test result by commit and reuses it while that commit stays the base. A GitHub-hosted runner starts empty each time: keep baseline-dir with actions/cache, keyed on the base commit.",
  ],
  [
    "baseline-dir",
    ".aperture/check-baseline",
    "Where the cache is written, when baseline is cache.",
  ],
  [
    "comment",
    "false",
    "Legacy opt-in: true can update one comment on a verified same-repository pull_request event. Only use with trusted code; never give a job running untrusted PR code write access. Forks and refused comments leave the checks unchanged.",
  ],
  [
    "github-token",
    "the workflow's token",
    "What the comment is posted with, and what maintainer mode uses to list other open pull requests.",
  ],
  [
    "check-registry",
    "true",
    "Look up newly added package names on the public npm registry. Only the package name is sent, never the project's code. false turns it off.",
  ],
  [
    "mode",
    "off",
    "maintainer turns on opt-in reviews for possible duplicates, missing AI disclosure, code with no test, and oversized diffs. Findings are amber and never fail the step. Each one can be turned off or set in .aperture/checks.json.",
  ],
];

const MARK: Record<string, string> = { pass: "✓", fail: "✗", warn: "!", skip: "–" };

function Block({ title, children }: { title: string; children: string }) {
  return (
    <div className="min-w-0">
      <p className="text-xs font-medium text-muted">{title}</p>
      <pre className="mt-1 rounded-lg border border-border bg-surface p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">
        {children}
      </pre>
    </div>
  );
}

/** The Bot page's Check tab: what Agent Check is, the two ways to run it, and a real run. */
export function CheckGuide({ children }: { children?: ReactNode }) {
  const annotation = RUN_EXAMPLE.annotations[0] ?? "";
  const annotated = /file=([^,]+),line=(\d+)/.exec(annotation);
  const message = annotation.split("::").at(-1) ?? "";

  return (
    <div>
      <h2 className="text-3xl font-medium tracking-tight text-balance sm:text-4xl">
        Aperture Agent Check
      </h2>
      <p className="mt-3 text-lg text-pretty text-fg">
        Open-source, deterministic checks for AI agents&apos; pull requests, before they merge.
      </p>
      <p className="mt-4 text-pretty text-muted">
        Copilot, Codex, Claude Code, Grok Bot and other agents open pull requests on their own now.
        Agent Check gives every pull request, theirs and yours, the checks the Aperture editor runs
        on every staged change. It runs on your runner, and is free.
      </p>

      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        <section className="rounded-2xl border border-border bg-surface p-5">
          <p className="text-xs font-medium tracking-[0.14em] text-subtle uppercase">
            With the bot
          </p>
          <p className="mt-2 text-sm text-pretty text-muted">
            Comment <code className="font-mono text-xs text-fg">/aperture check</code> on a pull
            request, or turn on <span className="text-fg">Check every pull request</span> in a
            bot&apos;s standing jobs. The report is one comment on the pull request, updated on each
            push. Tests run in the bot&apos;s container with no network. No model key needed.
          </p>
        </section>
        <section className="rounded-2xl border border-border bg-surface p-5">
          <p className="text-xs font-medium tracking-[0.14em] text-subtle uppercase">On its own</p>
          <p className="mt-2 text-sm text-pretty text-muted">
            One workflow step, no bot or extra token. A red check marks the line in the pull request
            and fails the step: make it a required check, and red blocks the merge.
          </p>
          <a
            href={ACTION_REPO}
            className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-3")}
          >
            Get the action
            <ArrowRight className="size-4" />
          </a>
        </section>
      </div>

      {children}

      <h3 className="mt-14 text-xl font-medium tracking-tight">Add the action</h3>
      <div className="mt-3">
        <CopyBlock title=".github/workflows/aperture-agent-check.yml">{WORKFLOW}</CopyBlock>
      </div>
      <p className="mt-3 text-sm text-pretty text-muted">
        This workflow uses a read-only token, does not keep the checkout credential in Git, and
        leaves results in Checks and the run summary. Update older workflows that grant write
        access. Never give untrusted pull request code write permissions or secrets.
      </p>

      <h3 className="mt-14 text-xl font-medium tracking-tight">What it checks</h3>
      <ul className="mt-3 space-y-3">
        {CHECKS.map(([name, what]) => (
          <li key={name} className="text-sm leading-relaxed text-muted">
            <span className="font-medium text-fg">{name}.</span> {what}
          </li>
        ))}
      </ul>

      <h3 id="run" className="mt-14 scroll-mt-24 text-xl font-medium tracking-tight">
        A run
      </h3>
      <p className="mt-2 text-sm leading-relaxed text-pretty text-muted">
        A pull request gives <span className="font-mono text-xs">formatPrice</span> a currency
        argument. The file it changed is fine on its own;{" "}
        <span className="font-mono text-xs">src/cart.ts</span>, which it never opened, still calls
        it the old way, and a test fails. This is the run, word for word; a test keeps this page
        equal to what the action prints.
      </p>
      <div className="mt-4 space-y-3">
        <Block title="The change: src/price.ts">{RUN_EXAMPLE.change["src/price.ts"]!}</Block>
        <div className="min-w-0">
          <p className="text-xs font-medium text-muted">The run</p>
          <div className="mt-1 rounded-lg border border-border bg-surface p-3 font-mono text-xs leading-relaxed">
            <p className="text-fg">{RUN_EXAMPLE.headline}</p>
            <ul className="mt-2 space-y-1">
              {RUN_EXAMPLE.rows.map((row) => (
                <li key={row.label} className="[overflow-wrap:anywhere]">
                  <span
                    className={
                      row.status === "fail"
                        ? "text-danger"
                        : row.status === "pass"
                          ? "text-ok"
                          : "text-subtle"
                    }
                  >
                    {MARK[row.status]}
                  </span>{" "}
                  {row.label}: {row.detail}
                </li>
              ))}
            </ul>
          </div>
        </div>
        {annotated && (
          <p className="text-sm leading-relaxed text-muted">
            In the pull request&apos;s Files changed tab,{" "}
            <span className="font-mono text-xs text-fg">
              {annotated[1]} line {annotated[2]}
            </span>{" "}
            is marked: <span className="text-fg">{message}</span>
          </p>
        )}
      </div>

      <h3 className="mt-14 text-xl font-medium tracking-tight">The action&apos;s settings</h3>
      {/* Focusable, so a keyboard can scroll it sideways on a phone. */}
      <div
        className="mt-3 overflow-x-auto rounded-xl border border-border focus-visible:outline-2 focus-visible:outline-accent"
        tabIndex={0}
        role="region"
        aria-label="The action's settings"
      >
        <table className="w-full text-left text-sm">
          <thead className="bg-surface text-xs text-subtle">
            <tr>
              <th className="px-3 py-2 font-medium">Input</th>
              <th className="px-3 py-2 font-medium">Default</th>
              <th className="px-3 py-2 font-medium">What it does</th>
            </tr>
          </thead>
          <tbody>
            {INPUTS.map(([name, fallback, what]) => (
              <tr key={name} className="border-t border-border align-top">
                <td className="px-3 py-2 font-mono text-xs text-fg">{name}</td>
                <td className="px-3 py-2 text-muted">{fallback}</td>
                <td className="px-3 py-2 text-muted">{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-subtle">
        Output: <span className="font-mono">verdict</span>, red or clear. The bot sets the same
        output after a check.
      </p>

      <h3 className="mt-14 text-xl font-medium tracking-tight">What leaves the runner</h3>
      <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
        With <span className="font-mono text-xs">check-registry</span> on (the default), the action
        looks up each newly added package name on the public npm registry. It sends only the package
        name, never the project&apos;s code. Turn it off with{" "}
        <span className="font-mono text-xs">check-registry: false</span>. With{" "}
        <span className="font-mono text-xs">comment</span> on in a trusted workflow, a
        same-repository comment may go to GitHub&apos;s API. With tests on, the action runs pull
        request code, as any test step does. It is not a sandbox. Use{" "}
        <span className="font-mono text-xs">pull_request</span> with read-only permissions and no
        secrets; never run untrusted code under{" "}
        <span className="font-mono text-xs">pull_request_target</span> or{" "}
        <span className="font-mono text-xs">workflow_run</span> with elevated permissions. The bot
        checks only pull requests from branches of the repository itself, never a fork&apos;s.
      </p>

      <h3 className="mt-14 text-xl font-medium tracking-tight">How good is it</h3>
      <p className="mt-3 text-sm leading-relaxed text-pretty text-muted">
        These are the checks the{" "}
        <Link to="/benchmark" className="text-fg underline underline-offset-2">
          benchmark
        </Link>{" "}
        measures on {bench.bad + bench.good} edits an agent might make. With the tests run, they
        stop {bench.caughtCatchable} of the {bench.catchable} mistakes a check can see. Without
        running anything, {AGENT_STOPS} of the {bench.bad} bad edits. {bench.falseAlarms} of the{" "}
        {bench.good} correct edits is flagged.
      </p>

      <h3 className="mt-14 text-xl font-medium tracking-tight">Badge</h3>
      <div className="mt-3">
        <CopyBlock title="README.md">{BADGE}</CopyBlock>
      </div>

      <p className="mt-14 text-sm leading-relaxed text-muted">
        Want an agent to check its work before it even opens the pull request?{" "}
        <Link to="/bot" search={{ tab: "agents" }} className="text-fg underline underline-offset-2">
          Connect it to Aperture
        </Link>
        . The source is in{" "}
        <a
          href="https://github.com/Hankaws/aperture/tree/main/packages/agent-check"
          className="text-fg underline underline-offset-2"
        >
          Hankaws/aperture
        </a>
        , MIT.
      </p>
    </div>
  );
}
