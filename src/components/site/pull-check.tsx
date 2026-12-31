import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, useHydrated, useNavigate } from "@tanstack/react-router";
import {
  AlertTriangle,
  Check,
  ChevronRight,
  ExternalLink,
  History,
  Link2,
  Loader2,
  Minus,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { ChangeMap } from "@/components/site/change-map";
import { CopyBlock } from "@/components/site/copy-block";
import { CopyCheckComment } from "@/components/site/copy-check-comment";
import { checkCommentMarkdown } from "@/lib/github/check-comment";
import { ResultImage } from "@/components/site/result-image";
import { RecentChecks } from "@/components/site/recent-checks";
import { ConnectWithGithub } from "@/components/site/github-connect";
import { authEnabled } from "@/lib/auth/client";
import { checkPublicPull, type PublicCheckResult } from "@/lib/github/public-pull";
import { isSampleCheckPull, sampleCheckResult } from "@/lib/github/public-check-sample";
import { countAfterExample, countOnce } from "@/lib/count-once";
import {
  AGENT_CHECK_WORKFLOW_PATH,
  agentCheckWorkflow,
  installUrl,
  type Install,
} from "@/lib/github/agent-check-workflow";
import { openAgentCheck } from "@/lib/github/agent-check-pr";
import { headline, shareMarkdown, verdictSentence } from "@/lib/github/check-summary";
import { parsePullLink, pullLinkFromPath, pullLinkPath, pullUrl } from "@/lib/github/pull-link";
import {
  clearRecent,
  keepRecent,
  keptChecks,
  readRecent,
  sinceLast,
  type Recent,
  type Since,
} from "@/lib/github/recent-checks";
import type { CheckRow } from "@/lib/workspace/checks";
import { cn } from "@/lib/utils";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { rememberCheckReturn, rememberOpenRepo, takeCheckReturn } from "@/lib/workspace/project";

/**
 * Real agent pull requests, red first: the first thing a visitor sees is a catch. Picked from the
 * proof run (137 agent pull requests, PR #276) for verdicts that are the same before and after
 * the parse fix, on merged pull requests, so the label stays true.
 */
const EXAMPLES: ReadonlyArray<{
  pr: string;
  agent: string;
  verdict: "red" | "clear" | "look";
  label: string;
}> = [
  { pr: "Julieisbaka/Tagline#43", agent: "Copilot", verdict: "red", label: "1 red" },
  { pr: "langfuse/langfuse#20929", agent: "Cursor", verdict: "clear", label: "nothing red" },
  { pr: "compulim/onvif-camera#10", agent: "Copilot", verdict: "look", label: "1 to look at" },
];

type Ok = Extract<PublicCheckResult, { ok: true }>;

/** What a result looks like, before anything is checked: recorded, and the same on every visit. */
const SAMPLE: Ok = sampleCheckResult(new Date("2026-12-17T09:00:00Z"));
const LINK_ERROR =
  "That link is not a change on GitHub. Paste one like https://github.com/owner/repo/pull/12.";

/** The check page: paste a public pull request's link, read Aperture's checks on it, share the result. */
export function PullCheck({ pr, example = false }: { pr?: string; example?: boolean }) {
  const navigate = useNavigate();
  const hydrated = useHydrated();
  const fromPath = pr ? pullLinkFromPath(pr) : null;
  const [text, setText] = useState(fromPath ? pullUrl(fromPath) : (pr ?? ""));
  const field = useRef<HTMLInputElement>(null);
  // Pasted before the page's scripts were there: the field still holds it, until it is drawn again.
  useLayoutEffect(() => {
    if (field.current?.value) setText(field.current.value);
  }, []);
  const [busy, setBusy] = useState(Boolean(pr));
  const [error, setError] = useState<string | null>(null);
  const [inputError, setInputError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const request = useRef(0);
  // GitHub's shared limit stopped the read: a GitHub account of their own would get past it.
  const [connect, setConnect] = useState(false);
  const [result, setResult] = useState<Ok | null>(null);
  // Checked this pull request before, in this browser: what changed since.
  const [since, setSince] = useState<Since | null>(null);
  // Checks made in this browser, read once it is in the browser (there is no storage on the server).
  const [recent, setRecent] = useState<Recent[]>([]);
  useEffect(() => setRecent(readRecent()), []);

  const previousPr = useRef(pr);
  // Invalidate before paint on route history changes, not just when the old
  // effect's passive cleanup runs (A -> B -> A is still a different request).
  useLayoutEffect(() => {
    request.current++;
    if (previousPr.current !== pr) {
      // Browser Back returns to the same pasted link. Only an explicit
      // "Start a new check" clears the input.
      if (pr) {
        const link = pullLinkFromPath(pr);
        setText(link ? pullUrl(link) : pr);
      }
      setInputError(null);
      setBusy(Boolean(pr));
      setError(null);
      setConnect(false);
      setResult(null);
      setSince(null);
      previousPr.current = pr;
    }
  }, [pr]);

  useEffect(() => {
    // Back at the form, from a result or while one is read: neither belongs there.
    setBusy(Boolean(pr));
    setError(null);
    setConnect(false);
    setResult(null);
    setSince(null);
    if (!pr) return;
    const id = ++request.current;
    let cancelled = false;
    const current = () => !cancelled && request.current === id;
    const link = pullLinkFromPath(pr);
    if (!link) {
      setBusy(false);
      setError(LINK_ERROR);
      return;
    }
    setText(pullUrl(link));
    checkPublicPull({ data: { pr } })
      .then((out) => {
        if (!current()) return;
        if (out.ok) {
          const key = `${out.pull.owner}/${out.pull.repo}/${out.pull.number}`;
          const now = { verdict: out.verdict, said: headline(out.rows), title: out.pull.title };
          // Read before this check is kept, so the comparison is with the one before it.
          const previous = readRecent().find((item) => item.pr === key);
          setResult(out);
          // A real check, after an example in this tab: what the example is for (event-counts.ts).
          if (!isSampleCheckPull(out.pull)) countAfterExample("check-after-example");
          setSince(sinceLast(previous, { ...now, rows: out.rows }, Date.now()));
          setRecent(
            keepRecent({
              pr: key,
              ...now,
              checks: keptChecks(out.rows),
              at: new Date().toISOString(),
            }),
          );
        } else {
          setError(out.error);
          setConnect(out.connect === true);
        }
      })
      .catch(() => current() && setError("Could not reach the check. Try again in a moment."))
      .finally(() => current() && setBusy(false));
    return () => {
      cancelled = true;
    };
  }, [pr, attempt]);

  function clearOutcome(working: boolean) {
    // A click invalidates the old request immediately, even if navigation has
    // not committed yet. Its completion must not change history or the verdict.
    request.current++;
    setBusy(working);
    setError(null);
    setInputError(null);
    setConnect(false);
    setResult(null);
    setSince(null);
  }

  function retry() {
    if (!pr || busy || !pullLinkFromPath(pr)) return;
    clearOutcome(true);
    setAttempt((n) => n + 1);
  }

  function submit(value: string) {
    const link = parsePullLink(value);
    if (!link) {
      setInputError(LINK_ERROR);
      field.current?.focus();
      return;
    }
    const path = pullLinkPath(link);
    if (path === pr) {
      retry();
      return;
    }
    clearOutcome(true);
    void navigate({ to: "/check", search: { pr: path } });
  }

  function reset() {
    // Leaving a sign-in attempt via Back may have left a pending return.
    // An explicit new check should not reopen it; normal auth returns still do.
    takeCheckReturn();
    clearOutcome(false);
    setText("");
    field.current?.focus();
    void navigate({ to: "/check", search: {} });
  }

  return (
    <div className="max-w-3xl">
      <label htmlFor="pull-link" className="mb-2 block text-sm font-medium text-fg">
        GitHub pull request link
      </label>
      {/* Sent before the page's scripts are there, the browser opens the same address itself. */}
      <form
        action="/check"
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          submit(text);
        }}
      >
        <input
          id="pull-link"
          ref={field}
          name="pr"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setInputError(null);
          }}
          aria-describedby={inputError ? "pull-link-hint pull-link-error" : "pull-link-hint"}
          aria-invalid={inputError ? true : undefined}
          placeholder="https://github.com/owner/repo/pull/12"
          autoComplete="off"
          spellCheck={false}
          className="h-11 w-full min-w-0 rounded-lg border border-border bg-elevated px-3 sm:flex-1 text-sm text-fg placeholder:text-subtle focus:border-accent/60"
        />
        <Button
          type="submit"
          size="lg"
          disabled={hydrated && (busy || !text.trim())}
          className="h-11"
        >
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {busy ? "Checking…" : "Check it"}
        </Button>
      </form>
      <p id="pull-link-hint" className="mt-2 text-sm text-muted">
        Paste a public pull request URL or enter owner/repo#12. No sign-in required.
      </p>
      {inputError && (
        <p id="pull-link-error" role="alert" className="mt-2 text-sm text-danger">
          {inputError}
        </p>
      )}
      {pr && (
        <div className="mt-3 flex flex-wrap gap-2">
          {result && (
            <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={retry}>
              Check again
            </Button>
          )}
          <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={reset}>
            Start a new check
          </Button>
        </div>
      )}
      {!pr && (
        <details
          className="group mt-5 rounded-xl border border-border bg-surface p-3 sm:p-4"
          data-check-sample-toggle
          // Opened by ?example=1 (the home page's glance at a result); closed after that if they like.
          ref={(el) => {
            if (el && example && !el.dataset.opened) {
              el.dataset.opened = "1";
              el.open = true;
            }
          }}
        >
          <summary
            className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-sm font-medium text-fg hover:underline [&::-webkit-details-marker]:hidden"
            // Opened by hand (not by ?example=1): counted once in this tab (event-counts.ts).
            onClick={(event) => {
              if (!(event.currentTarget.parentElement as HTMLDetailsElement).open)
                countOnce("example-check");
            }}
          >
            <ChevronRight
              className="size-4 transition-transform group-open:rotate-90"
              aria-hidden
            />
            <span>
              What a result looks like{" "}
              <span className="block font-normal text-muted">
                Recorded example · no GitHub request
              </span>
            </span>
          </summary>
          <p className="mt-2 text-sm text-pretty text-muted">
            This fictional result illustrates the fuller Agent Check report, including Types. The
            public checker cannot run Types or tests; those need the repository installed.
          </p>
          <Result result={SAMPLE} since={null} sample />
        </details>
      )}
      {!pr && (
        <div
          className="mt-3 grid gap-2 text-xs text-subtle sm:flex sm:flex-wrap sm:items-center"
          data-examples
        >
          <span>Live examples (checked again now):</span>
          {EXAMPLES.map((example) => (
            <Link
              key={example.pr}
              to="/check"
              search={{ pr: pullLinkPath(parsePullLink(example.pr)!) }}
              data-example={example.verdict}
              title={example.pr}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-md border border-border px-3 py-1 text-sm text-fg hover:bg-elevated"
            >
              <span
                className={cn(
                  "font-medium",
                  example.verdict === "red"
                    ? "text-danger"
                    : example.verdict === "look"
                      ? "text-warn"
                      : "text-ok",
                )}
              >
                {example.agent}{" "}
                {example.verdict === "red"
                  ? "got something wrong"
                  : example.verdict === "look"
                    ? "left one thing to look at"
                    : "got nothing wrong"}
              </span>
            </Link>
          ))}
        </div>
      )}
      {!pr && recent.length > 0 && (
        <RecentChecks
          list={recent}
          onOpen={(path) => {
            const link = pullLinkFromPath(path);
            if (link) setText(pullUrl(link));
            void navigate({ to: "/check", search: { pr: path } });
          }}
          onClear={() => {
            clearRecent();
            setRecent([]);
          }}
        />
      )}
      {error && (
        <div className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-3 py-3">
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
          {pr && pullLinkFromPath(pr) && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="mt-3 min-h-11"
              onClick={retry}
            >
              Retry check
            </Button>
          )}
        </div>
      )}
      {error && connect && authEnabled && pr && (
        <div
          className="mt-3 flex flex-col gap-3 rounded-lg border border-border bg-surface px-3 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
          data-check-connect
        >
          <p className="text-pretty text-muted">
            Connect your GitHub account and it is read with your own limit instead. You come back
            here, and the check runs again.
          </p>
          <ConnectWithGithub next={`/check?pr=${encodeURIComponent(pr)}`} className="shrink-0" />
        </div>
      )}
      {/* Always mounted, so a screen reader hears the verdict when it arrives, not only the wait. */}
      <p className="sr-only" aria-live="polite" data-check-announce>
        {busy
          ? "Reading the pull request from GitHub and checking it."
          : result
            ? `${verdictSentence(result.rows).headline}. ${result.ci}${since ? ` ${since.text}` : ""}${since?.changes.length ? ` ${since.changes.join(". ")}.` : ""}`
            : ""}
      </p>
      {/* A shared ?pr= link fills this in after load: hold a screen's height so the footer does not jump. */}
      <div className={cn(pr && busy && "min-h-[100svh]")} data-check-slot aria-busy={busy}>
        {busy && (
          <p className="mt-6 flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" aria-hidden /> Reading the pull request from
            GitHub and checking it…
          </p>
        )}
        {result && <Result result={result} since={since} />}
      </div>
    </div>
  );
}

function RowIcon({ status }: { status: CheckRow["status"] }) {
  if (status === "pass")
    return <Check className="mt-0.5 size-4 shrink-0 text-ok" strokeWidth={2.4} />;
  if (status === "fail")
    return <X className="mt-0.5 size-4 shrink-0 text-danger" strokeWidth={2.6} />;
  if (status === "warn") return <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" />;
  return <Minus className="mt-0.5 size-4 shrink-0 text-subtle" />;
}

/**
 * One check's result. `sample`: the recorded example under "What a result looks like", about a
 * made-up pull request, so nothing on it links to GitHub, opens the repository or shares it.
 */
function Result({
  result,
  since,
  sample = false,
}: {
  result: Ok;
  since: Since | null;
  sample?: boolean;
}) {
  const { pull, rows, verdict } = result;
  const link = { owner: pull.owner, repo: pull.repo, number: pull.number };
  const [origin, setOrigin] = useState("https://aperturesais.grok.me");
  useEffect(() => setOrigin(window.location.origin), []);
  // The result's own address, printed on its picture; links passed on carry `from=share`, which
  // /check counts once when opened and then drops from the address (event-counts.ts).
  const resultUrl = `${origin}/check?pr=${pullLinkPath(link)}`;
  const shareUrl = `${resultUrl}&from=share`;
  const setupUrl = `${origin}/bot?tab=check`;
  const said = headline(rows);
  const sentence = verdictSentence(rows);
  const post = `Aperture checked ${pull.owner}/${pull.repo}#${pull.number}${pull.agent ? `, written by ${pull.agent}` : ""}: ${said}.`;
  const comment = shareMarkdown(rows, shareUrl, setupUrl, result.ci);

  return (
    <section
      className={sample ? "mt-3" : "mt-8"}
      aria-labelledby={sample ? "check-sample" : "check-result"}
      data-pull-check={sample ? undefined : verdict}
      data-check-sample={sample ? verdict : undefined}
    >
      <div className="rounded-2xl border border-border bg-surface">
        <header className="border-b border-border p-4 sm:p-5">
          <p className="font-mono text-xs text-subtle">
            {pull.owner}/{pull.repo} #{pull.number}
            {pull.state && ` · ${pull.state}`} · {pull.changedFiles}{" "}
            {pull.changedFiles === 1 ? "file" : "files"} changed
          </p>
          <h2
            id={sample ? "check-sample" : "check-result"}
            className="mt-1 text-lg font-medium tracking-tight text-pretty"
          >
            {sample ? (
              pull.title
            ) : (
              <a href={pullUrl(link)} target="_blank" rel="noreferrer" className="hover:underline">
                {pull.title}
                <ExternalLink className="ml-1.5 inline size-3.5 align-baseline text-subtle" />
              </a>
            )}
          </h2>
          <p className="mt-1 text-sm text-muted">
            by {pull.author || "someone"}
            {pull.agent && (
              <span className="ml-2 rounded-md border border-border bg-elevated px-1.5 py-0.5 text-xs text-fg">
                {pull.agent}
              </span>
            )}
          </p>
          {/* The answer first, in the editor's words; the rows under it are the evidence. */}
          <div
            className={cn(
              "mt-4 rounded-xl px-3 py-2.5",
              verdict === "red" ? "bg-danger/10" : verdict === "look" ? "bg-warn/10" : "bg-ok/10",
            )}
            data-check-verdict={verdict}
          >
            <p
              className={cn(
                "flex items-start gap-2 text-lg leading-snug font-semibold tracking-tight sm:text-xl",
                verdict === "red" ? "text-danger" : verdict === "look" ? "text-warn" : "text-ok",
              )}
            >
              {verdict === "red" ? (
                <X className="mt-1 size-5 shrink-0" aria-hidden />
              ) : verdict === "look" ? (
                <AlertTriangle className="mt-1 size-5 shrink-0" aria-hidden />
              ) : (
                <Check className="mt-1 size-5 shrink-0" aria-hidden />
              )}
              {sentence.headline}
            </p>
            {sentence.detail && <p className="mt-1 text-sm text-muted">{sentence.detail}</p>}
            {result.ci && (
              <p className="mt-1 text-sm text-muted" data-pr-ci="">
                {result.ci}
              </p>
            )}
          </div>
          {since && (
            <p
              className={cn(
                "mt-2 flex items-start gap-1.5 text-sm",
                since.tone === "better"
                  ? "text-ok"
                  : since.tone === "worse"
                    ? "text-danger"
                    : "text-muted",
              )}
              data-since-last={since.tone}
            >
              <History className="mt-0.5 size-4 shrink-0" aria-hidden />
              {since.text}
            </p>
          )}
          {since && since.changes.length > 0 && (
            <ul className="mt-1 space-y-0.5 pl-5.5 text-sm text-muted" data-since-changes>
              {since.changes.map((change) => (
                <li key={change}>{change}</li>
              ))}
            </ul>
          )}
          {!sample && (
            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2">
              <CopyCheckComment
                key={result.checkedAt + pullLinkPath(link)}
                comment={checkCommentMarkdown(result, origin)}
              />
              <OpenInEditor owner={pull.owner} repo={pull.repo} />
            </div>
          )}
        </header>
        {result.map && <ChangeMap map={result.map} />}
        {rows.length === 0 ? (
          <p className="p-5 text-sm text-muted">
            Nothing in this pull request could be read as text, so there is nothing to check.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex gap-3 p-4 sm:px-5"
                data-row={row.id}
                data-status={row.status}
              >
                <RowIcon status={row.status} />
                <div className="min-w-0 flex-1">
                  <p
                    className={cn(
                      "text-sm font-medium",
                      row.status === "fail" ? "text-danger" : "text-fg",
                    )}
                  >
                    {row.label}
                  </p>
                  <p className="mt-0.5 text-sm break-words text-muted">{row.detail}</p>
                  {row.evidence && row.status === "fail" && (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-subtle hover:text-fg">
                        What it saw
                      </summary>
                      <pre className="mt-2 max-h-64 overflow-auto rounded-md border border-border bg-bg p-3 font-mono text-xs leading-5 whitespace-pre-wrap text-muted">
                        {row.evidence}
                      </pre>
                    </details>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
        {(result.notChecked.length > 0 || result.notes.length > 0) && (
          <div className="border-t border-border p-4 text-xs text-subtle sm:px-5">
            {result.notes.map((note) => (
              <p key={note}>{note}</p>
            ))}
            {result.notChecked.length > 0 && (
              <p className="break-words">
                Not read (binary, over 1 MB, or not text):{" "}
                {result.notChecked.slice(0, 8).join(", ")}
                {result.notChecked.length > 8 && ` and ${result.notChecked.length - 8} more`}.
              </p>
            )}
          </div>
        )}
      </div>

      {!sample && (
        <>
          <p className="mt-3 text-xs text-pretty text-subtle">
            Read from GitHub {new Date(result.checkedAt).toLocaleString()}. Nothing was installed
            and none of the pull request&apos;s code ran: Types and the tests need the project
            installed, so Agent Check runs them in the repository&apos;s own CI.
          </p>

          <div className="mt-8 grid items-start gap-4 sm:grid-cols-2">
            <AddAgentCheck
              pull={pull}
              setup={result.setup}
              comment={comment}
              prPath={pullLinkPath(link)}
            />
            <div className="rounded-2xl border border-border bg-surface p-4">
              <p className="flex items-center gap-2 text-sm font-medium">
                <Link2 className="size-4 text-subtle" /> Share this check
              </p>
              {/* Passed on to someone else: counted once in this tab (event-counts.ts). */}
              <CopyBlock title="Link" className="mt-3" onCopy={() => countOnce("result-shared")}>
                {shareUrl}
              </CopyBlock>
              <a
                href={`https://x.com/intent/post?text=${encodeURIComponent(post)}&url=${encodeURIComponent(shareUrl)}`}
                target="_blank"
                rel="noreferrer"
                onClick={() => countOnce("result-shared")}
                className={cn(buttonVariants({ variant: "outline", size: "sm" }), "mt-3")}
              >
                Post it on X
              </a>
              <ResultImage
                input={{ pull, rows, verdict, map: result.map, url: resultUrl, since }}
                onShared={() => countOnce("result-shared")}
              />
            </div>
          </div>
          <CopyBlock title="A comment for the pull request" className="mt-4">
            {comment}
          </CopyBlock>
        </>
      )}
    </section>
  );
}

/** Opens this repository as the project. Signed out, it waits until sign-in. */
function OpenInEditor({ owner, repo }: { owner: string; repo: string }) {
  const { user, isPending } = useCurrentUserState();
  const slug = `${owner}/${repo}`;
  const className = "inline-flex min-h-6 items-center text-sm text-fg underline underline-offset-2";
  if (!isPending && !user) {
    return (
      <Link
        to="/login"
        search={{ next: "/app" }}
        className={className}
        onClick={() => rememberOpenRepo(slug)}
      >
        Open this repository in the editor
      </Link>
    );
  }
  return (
    <Link to="/app" search={{ open: slug }} className={className}>
      Open this repository in the editor
    </Link>
  );
}

/** How the workflow installs the repository's packages, in a few words. */
function installNote(install: Install): string {
  if (!install) return "There is no package.json at the root, so it runs without the tests.";
  const how =
    install.manager === "npm"
      ? install.locked
        ? "npm ci"
        : "npm install, as there is no lockfile"
      : install.manager;
  return `It installs with ${how}, as this repository does.`;
}

/** Turns one check into every check: a pull request that adds it, or the comment for someone who can. */
function AddAgentCheck({
  pull,
  setup,
  comment,
  prPath,
}: {
  pull: Ok["pull"];
  setup: Ok["setup"];
  comment: string;
  prPath: string;
}) {
  const { user, isPending } = useCurrentUserState();
  const { install, branch } = setup;
  const workflow = agentCheckWorkflow(install);
  const manualUrl = installUrl(pull, branch, workflow);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<"open" | "send" | "connect">("open");
  const [opened, setOpened] = useState<{ url: string; already?: boolean } | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function copyComment() {
    countAfterExample("add-after-example");
    try {
      await navigator.clipboard.writeText(comment);
      setCopied(true);
    } catch {
      setCopied(false);
      setError("Could not copy it. The comment is just below.");
    }
  }

  async function open() {
    if (!branch || busy) return;
    // Pressed after an example in this tab: counted once (event-counts.ts).
    countAfterExample("add-after-example");
    setBusy(true);
    setError(null);
    try {
      const result = await openAgentCheck({
        data: { owner: pull.owner, repo: pull.repo, branch, install },
      });
      if (result.ok) {
        setOpened({ url: result.url, already: result.already });
        return;
      }
      setMode(result.kind);
      setError(result.error);
    } catch {
      setError(
        "Could not open the pull request. Review the workflow on GitHub before trying again.",
      );
    } finally {
      setBusy(false);
    }
  }

  const asking = !opened && mode === "open" && Boolean(branch) && !isPending && Boolean(user);

  return (
    <div
      className="min-w-0 rounded-2xl border border-accent/40 bg-surface p-4"
      data-add-agent-check
    >
      <p className="text-sm font-medium text-pretty">
        Check every new change in {pull.owner}/{pull.repo}
      </p>
      <p className="mt-1 text-sm text-pretty text-muted">
        Each pull request gets annotations and a run summary, with read-only repository access.{" "}
        {installNote(install)}
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
        {opened ? (
          <a
            href={opened.url}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants({ size: "sm" }))}
          >
            {opened.already ? "Review existing workflow" : "The pull request is open"}
            <ExternalLink className="size-3.5" />
          </a>
        ) : mode === "send" || !branch ? (
          <Button type="button" size="sm" onClick={() => void copyComment()}>
            {copied ? "Copied" : "Send this to the person who can"}
          </Button>
        ) : !isPending && !user ? (
          <Link
            to="/login"
            search={{ next: "/check" }}
            className={cn(buttonVariants({ size: "sm" }))}
            onClick={() => {
              countAfterExample("add-after-example");
              rememberCheckReturn(prPath);
            }}
          >
            Check every new change
          </Link>
        ) : mode === "connect" ? (
          <Link
            to="/settings"
            search={{ tab: "plan" }}
            className={cn(buttonVariants({ size: "sm" }))}
          >
            Connect GitHub
          </Link>
        ) : (
          <Button type="button" size="sm" disabled={busy} onClick={() => void open()}>
            {busy && <Loader2 className="size-4 animate-spin" />}
            Check every new change
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-pretty text-muted">
          {error}
        </p>
      )}
      {opened?.already && (
        <p className="mt-2 text-sm text-muted">
          A workflow file already exists at this path. Check its contents before assuming Agent
          Check is active.
        </p>
      )}
      {asking && (
        <p className="mt-2 text-xs text-pretty text-subtle">
          Opens a pull request that adds the check. Nothing else is written.
        </p>
      )}
      {(mode === "send" || !branch) && !opened && (
        <p className="mt-2 text-xs text-pretty text-subtle">
          {branch
            ? "Review the workflow below, or send the comment to someone who can set it up."
            : "There is no branch to open this on. Send the comment to someone who can."}
        </p>
      )}
      {!opened && manualUrl && (
        <a
          href={manualUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-3 inline-flex min-h-11 items-center gap-1.5 text-sm underline underline-offset-2"
        >
          Add manually on GitHub <ExternalLink className="size-3.5" aria-hidden />
        </a>
      )}
      <details className="mt-3">
        <summary className="cursor-pointer text-xs text-subtle hover:text-fg">How it works</summary>
        <p className="mt-2 text-sm text-muted">
          Review this workflow against the default branch before committing it, especially if the
          pull request changes package managers.
        </p>
        <CopyBlock title={AGENT_CHECK_WORKFLOW_PATH} className="mt-2" wrap={false}>
          {workflow}
        </CopyBlock>
      </details>
    </div>
  );
}
