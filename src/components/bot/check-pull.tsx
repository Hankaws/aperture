import { useEffect, useState } from "react";
import { ArrowUpRight, Loader2, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listGithubRepos, type GithubRepoSummary } from "@/lib/github/api";
import { askBot } from "@/lib/github/bot";

/**
 * Asks the bot for Agent Check, a review, or a look-over: posts `/aperture
 * check`, `/aperture review`, or `/aperture look`. Check and review need a pull
 * request. A look does not: with no number it opens an issue and reports there.
 */
export function CheckPull() {
  const [repos, setRepos] = useState<GithubRepoSummary[] | null>(null);
  const [repo, setRepo] = useState("");
  const [number, setNumber] = useState("");
  const [busy, setBusy] = useState<"check" | "review" | "look" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ number: number; url: string; what: "check" | "review" | "look" } | null>(
    null,
  );

  useEffect(() => {
    let cancel = false;
    void listGithubRepos({ data: {} })
      .then((out) => {
        if (cancel) return;
        if (!out.ok) {
          setError(out.error);
          setRepos([]);
          return;
        }
        setRepos(out.repos);
        setRepo((r) => r || out.repos[0]?.fullName || "");
      })
      .catch(() => !cancel && setRepos([]));
    return () => {
      cancel = true;
    };
  }, []);

  const pull = Number(number.replace(/^#/, ""));
  const pullReady = Boolean(repo) && Number.isSafeInteger(pull) && pull > 0;
  const lookReady = Boolean(repo);

  async function send(what: "check" | "review" | "look") {
    const [owner, name] = repo.split("/");
    if (!owner || !name || busy) return;
    if (what !== "look" && !pullReady) return;
    setBusy(what);
    setError(null);
    setAsked(null);
    try {
      const out = await askBot({
        data:
          what === "look" && !pullReady
            ? { owner, repo: name, task: "look", title: "Look this repository over" }
            : { owner, repo: name, number: pull, task: what },
      });
      if (out.ok) setAsked({ number: out.number, url: out.url, what });
      else setError(out.error);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not ask the bot.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section
      className="mt-6 rounded-2xl border border-border bg-surface p-5"
      aria-labelledby="check-pull"
    >
      <h3 id="check-pull" className="flex items-center gap-2 text-sm font-medium">
        <ShieldCheck className="size-4 text-subtle" />
        Check, review, or look it over
      </h3>
      <p className="mt-1 text-sm text-pretty text-muted">
        Posts <code className="font-mono text-xs">/aperture check</code>,{" "}
        <code className="font-mono text-xs">/aperture review</code>, or{" "}
        <code className="font-mono text-xs">/aperture look</code> as you. Check and review need a
        pull request number. Look it over does not: with no number it opens an issue and reports
        there. The repository needs the bot&apos;s workflow: add it from a bot&apos;s Setup, on the
        Team tab.
      </p>
      <form
        className="mt-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          void send("check");
        }}
      >
        <select
          value={repo}
          onChange={(event) => setRepo(event.target.value)}
          disabled={!repos?.length}
          aria-label="Repository"
          className="h-10 min-w-0 flex-1 rounded-lg border border-border bg-elevated px-3 text-sm text-fg"
        >
          {repos === null && <option value="">Loading your repositories…</option>}
          {repos?.length === 0 && <option value="">No repositories</option>}
          {repos?.map((r) => (
            <option key={r.fullName} value={r.fullName}>
              {r.fullName}
            </option>
          ))}
        </select>
        <Input
          value={number}
          onChange={(event) => setNumber(event.target.value)}
          inputMode="numeric"
          placeholder="Pull request #"
          aria-label="Pull request number"
          className="sm:w-40"
        />
        <Button type="submit" disabled={busy !== null || !pullReady}>
          {busy === "check" && <Loader2 className="size-4 animate-spin" />}
          Check it
        </Button>
        <Button type="button" variant="outline" disabled={busy !== null || !pullReady} onClick={() => void send("review")}>
          {busy === "review" && <Loader2 className="size-4 animate-spin" />}
          Review it
        </Button>
        <Button type="button" variant="outline" disabled={busy !== null || !lookReady} onClick={() => void send("look")}>
          {busy === "look" && <Loader2 className="size-4 animate-spin" />}
          Look it over
        </Button>
      </form>
      {asked && (
        <p className="mt-3 text-sm text-muted">
          Asked for a {asked.what} on{" "}
          <a
            href={asked.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-0.5 text-accent hover:underline"
          >
            #{asked.number}
            <ArrowUpRight className="size-3.5" />
          </a>
          . The report lands there, and in the bot&apos;s Activity.
        </p>
      )}
      {error && <p className="mt-3 text-sm text-danger">{error}</p>}
    </section>
  );
}
