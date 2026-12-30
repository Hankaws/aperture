import { Link } from "@tanstack/react-router";
import { useCallback, useEffect, useId, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LearnMore } from "@/components/ui/learn-more";
import {
  checkHostedPullNow,
  listHostedChecks,
  turnOffHostedCheck,
  turnOnHostedCheck,
  type HostedAnswer,
  type HostedChecks,
} from "@/lib/github/hosted-check.api";
import type { HostedPull, HostedRepo } from "@/lib/github/hosted-check";
import { cn } from "@/lib/utils";

const POLL_MS = 5_000;
const ACTION = "h-11 sm:h-8";

const STATE: Record<HostedPull["state"], { word: string; tone: string }> = {
  running: { word: "Checking", tone: "text-muted" },
  success: { word: "Passed", tone: "text-ok" },
  failure: { word: "Red", tone: "text-danger" },
  error: { word: "Not checked", tone: "text-warn" },
};

/** Settings, Plan: the repositories whose pull requests Aperture checks on each push. */
export function HostedChecksCard({ connected }: { connected: boolean | null }) {
  const [checks, setChecks] = useState<HostedChecks | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [repo, setRepo] = useState("");
  const [block, setBlock] = useState(false);
  const repoId = useId();

  const load = useCallback(async () => {
    try {
      setChecks(await listHostedChecks());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  // Again when GitHub is connected or disconnected in the card above.
  useEffect(() => void load(), [load, connected]);

  const running = checks?.repos.some((r) => r.pulls.some((p) => p.state === "running")) ?? false;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [running, load]);

  async function act(work: () => Promise<HostedAnswer>, done: string): Promise<boolean> {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const answer = await work();
      if (!answer.ok) {
        setError(answer.error);
        return false;
      }
      if (answer.note) setNote(answer.note);
      else toast.success(done);
      await load();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "That did not work. Try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault();
    const name = repo
      .trim()
      .replace(/^https:\/\/github\.com\//, "")
      .replace(/(?:\.git)?\/?$/, "");
    if (await act(() => turnOnHostedCheck({ data: { repo: name, block } }), `On for ${name}`)) {
      setRepo("");
      setBlock(false);
    }
  }

  const repos = checks?.repos ?? [];
  return (
    <section
      aria-labelledby={`${repoId}-title`}
      className="rounded-2xl border border-border bg-surface p-5"
    >
      <h2 id={`${repoId}-title`} className="text-sm font-medium">
        Check pull requests
      </h2>
      <p className="mt-1 max-w-xl text-sm text-pretty text-muted">
        Aperture checks every push to a pull request, in private repositories too, and puts the
        result on GitHub. There is nothing to install.
      </p>
      <LearnMore className="mt-2 max-w-xl">
        <p>
          It looks for code that does not parse, imports of files or packages that are not there,
          risky lines and weakened tests. It does not install or run the project, so types and the
          tests themselves are not part of it. For those, add Agent Check to the repository&apos;s
          own workflow.
        </p>
      </LearnMore>

      {!checks ? (
        <div className="mt-4 flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
          {failed ? (
            <>
              <p className="text-danger">Could not load your repositories.</p>
              <Button variant="outline" size="sm" className={ACTION} onClick={() => void load()}>
                Retry
              </Button>
            </>
          ) : (
            <p className="text-subtle">Loading…</p>
          )}
        </div>
      ) : (
        <>
          {repos.length > 0 && (
            <ul className="mt-4 divide-y divide-border border-y border-border">
              {repos.map((row) => (
                <RepoRow key={row.id} row={row} busy={busy} allowed={checks.allowed} act={act} />
              ))}
            </ul>
          )}
          {!checks.allowed ? (
            <p className="mt-4 text-sm text-muted">
              {repos.length > 0 ? "Your plan no longer has this. " : "Part of Pro and Team. "}
              <Link to="/pricing" className="text-fg underline underline-offset-2">
                See plans
              </Link>
            </p>
          ) : !checks.connected ? (
            <p className="mt-4 text-sm text-muted">Connect GitHub above first.</p>
          ) : (
            <form className="mt-4 max-w-xl" onSubmit={(event) => void add(event)}>
              <label htmlFor={repoId} className="text-xs text-muted">
                Repository
              </label>
              <div className="mt-1 flex flex-col gap-2 sm:flex-row">
                <Input
                  id={repoId}
                  value={repo}
                  onChange={(event) => setRepo(event.target.value)}
                  placeholder="owner/name"
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="h-11 sm:h-10"
                />
                <Button type="submit" disabled={busy || !repo.trim()} className="h-11 sm:h-10">
                  {busy ? "Working…" : "Turn on"}
                </Button>
              </div>
              <label className="mt-3 flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={block}
                  onChange={(event) => setBlock(event.target.checked)}
                  className="mt-0.5 size-4 accent-[var(--color-accent)]"
                />
                <span>
                  Hold back a merge until the check passes
                  <span className="mt-0.5 block text-xs text-pretty text-subtle">
                    Adds a rule for the default branch on GitHub. It also stops pushes straight to
                    that branch.
                  </span>
                </span>
              </label>
            </form>
          )}
        </>
      )}
      {note && (
        <p role="status" className="mt-3 max-w-xl text-sm text-pretty text-warn">
          {note}
        </p>
      )}
      {error && (
        <p role="alert" className="mt-3 max-w-xl text-sm text-pretty text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

function RepoRow({
  row,
  busy,
  allowed,
  act,
}: {
  row: HostedRepo;
  busy: boolean;
  allowed: boolean;
  act: (work: () => Promise<HostedAnswer>, done: string) => Promise<boolean>;
}) {
  const [number, setNumber] = useState("");
  const pull = Number(number.replace(/^#/, ""));
  const check = (n: number) =>
    act(() => checkHostedPullNow({ data: { id: row.id, number: n } }), `Checking #${n}`);
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <a
          href={`https://github.com/${row.repo}/pulls`}
          target="_blank"
          rel="noreferrer"
          className="min-w-0 text-sm font-medium break-all underline-offset-2 hover:underline"
        >
          {row.repo}
        </a>
        <Button
          variant="ghost"
          size="sm"
          className={ACTION}
          disabled={busy}
          aria-label={`Turn off for ${row.repo}`}
          onClick={() =>
            void act(() => turnOffHostedCheck({ data: { id: row.id } }), `Off for ${row.repo}`)
          }
        >
          Turn off
        </Button>
      </div>
      {allowed && (
        <label className="mt-1 flex min-h-6 items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={row.blocks}
            disabled={busy}
            onChange={(event) => {
              const block = event.target.checked;
              void act(
                () => turnOnHostedCheck({ data: { repo: row.repo, block } }),
                block ? "Merges wait for the check" : "Merges no longer wait for the check",
              );
            }}
            className="size-4 accent-[var(--color-accent)]"
          />
          Hold back a merge until the check passes
        </label>
      )}
      {row.pulls.length > 0 ? (
        <ul className="mt-3 space-y-2" aria-live="polite">
          {row.pulls.map((p) => (
            <li key={p.number} className="flex items-baseline gap-3 text-sm">
              <a
                href={`https://github.com/${row.repo}/pull/${p.number}`}
                target="_blank"
                rel="noreferrer"
                className="shrink-0 tabular-nums underline-offset-2 hover:underline"
              >
                #{p.number}
              </a>
              <span className={cn("shrink-0", STATE[p.state].tone)}>{STATE[p.state].word}</span>
              <span className="min-w-0 text-pretty break-words text-muted">{p.summary}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-subtle">The next push to a pull request is checked.</p>
      )}
      {allowed && (
        <form
          className="mt-3 flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void check(pull).then((ok) => ok && setNumber(""));
          }}
        >
          <Input
            value={number}
            onChange={(event) => setNumber(event.target.value)}
            inputMode="numeric"
            placeholder="Number"
            aria-label={`Pull request number in ${row.repo}`}
            className="h-11 w-28 sm:h-8"
          />
          <Button
            type="submit"
            variant="outline"
            size="sm"
            className={ACTION}
            disabled={busy || !Number.isSafeInteger(pull) || pull < 1}
          >
            Check now
          </Button>
        </form>
      )}
    </li>
  );
}
