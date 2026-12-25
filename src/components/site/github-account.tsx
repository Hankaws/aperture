import { useEffect, useState } from "react";
import { LearnMore } from "@/components/ui/learn-more";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  clearGithubAccount,
  githubStatus,
  saveGithubToken,
  type GithubAccount,
} from "@/lib/github/api";
import { clearGithubToken } from "@/lib/github/roundtrip";
import type { TokenLeft } from "@/lib/github/token-left";
import { ConnectWithGithub } from "./github-connect";
import { TokenLeftNote } from "./token-left-note";
import { useGithubConnectAvailable, useGithubOutcome } from "@/lib/github/connect-hooks";

/** GitHub's new-token form with the scopes this card asks for already ticked. */
const NEW_TOKEN_URL =
  "https://github.com/settings/tokens/new?scopes=repo,workflow&description=Aperture";
/** GitHub's fine-grained token form: limited to the repositories the person picks. */
const NEW_FINE_GRAINED_URL = "https://github.com/settings/personal-access-tokens/new";

/** GitHub on the signed-in account. The token stays on the server. `onAccount` hears every change. */
export function GithubAccountCard({
  onAccount,
  reconnect = false,
  onConnected,
}: {
  onAccount?: (account: GithubAccount) => void;
  /** The saved token was refused: offer every way to connect again. */
  reconnect?: boolean;
  /** After a new token is saved, or after coming back from GitHub's approval. */
  onConnected?: () => void;
} = {}) {
  const [account, setAccount] = useState<GithubAccount | null>(null);
  const [left, setLeft] = useState<TokenLeft | null>(null);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Until the status is known the card offers no token box: a connected
  // account shown as "Not connected" invites pasting over a working token.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // With GitHub's approval screen on offer, the token box waits behind "Or paste a token".
  const canConnect = useGithubConnectAvailable();
  const [showToken, setShowToken] = useState(false);
  // Back from GitHub on the page that asked: the Bot page, or Settings on its own tab.
  const [here, setHere] = useState("/bot");
  useEffect(() => setHere(`${window.location.pathname}${window.location.search}`), []);
  useGithubOutcome(() => {
    setAttempt((n) => n + 1);
    onConnected?.();
  });

  useEffect(() => {
    let cancel = false;
    setLoadFailed(false);
    githubStatus()
      .then((next) => {
        if (!cancel) setAccount(next);
      })
      .catch(() => {
        if (!cancel) setLoadFailed(true);
      });
    return () => {
      cancel = true;
    };
  }, [attempt]);

  useEffect(() => {
    if (account) onAccount?.(account);
  }, [account, onAccount]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const next = await saveGithubToken({ data: { token } });
      if (!next.ok) {
        setError(next.error);
        return;
      }
      // The account holds it, encrypted. Nothing is kept in this browser.
      setToken("");
      setLeft(null);
      setAccount(next);
      toast.success(`GitHub connected as ${next.login}`);
      onConnected?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the token.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const next = await clearGithubAccount();
      setAccount(next);
      setLeft(next.left ?? null);
      clearGithubToken();
      toast.success("GitHub disconnected");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not disconnect.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium">GitHub</p>
          <p className="mt-1 max-w-xl text-sm text-pretty text-muted">
            Your bots and the editor work on GitHub as you, with this token. It is encrypted and
            never shown again.
          </p>
        </div>
        {!account ? (
          <span className="rounded-full border border-border px-2 py-0.5 text-xs text-subtle">
            {loadFailed ? "Unknown" : "Checking…"}
          </span>
        ) : account.connected && !reconnect ? (
          <span className="rounded-full border border-ok/30 bg-ok/10 px-2 py-0.5 text-xs text-ok">
            {account.login}
            {account.last4 ? ` ···${account.last4}` : ""}
          </span>
        ) : account.connected ? (
          <span className="rounded-full border border-danger/30 bg-danger/10 px-2 py-0.5 text-xs text-danger">
            Token refused
          </span>
        ) : (
          <span className="rounded-full border border-border px-2 py-0.5 text-xs text-subtle">
            Not connected
          </span>
        )}
      </div>
      {left && <TokenLeftNote left={left} className="mt-3 max-w-xl" />}
      {!account ? (
        loadFailed && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p className="text-sm text-danger">Could not check the GitHub connection.</p>
            <Button variant="outline" size="sm" onClick={() => setAttempt((n) => n + 1)}>
              Retry
            </Button>
          </div>
        )
      ) : account.connected && !reconnect ? (
        <div className="mt-4">
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>
            {busy ? "Disconnecting…" : "Disconnect"}
          </Button>
        </div>
      ) : canConnect && !showToken && !reconnect ? (
        <div className="mt-4">
          <ConnectWithGithub next={here} />
          <p className="mt-2 max-w-xl text-xs text-pretty text-subtle">
            GitHub asks you to approve access to your repositories and workflows, then sends you
            back here. The token it gives is saved on this account, encrypted.
          </p>
          <button
            type="button"
            onClick={() => setShowToken(true)}
            className="mt-1 inline-flex min-h-6 items-center text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
          >
            Or paste a token
          </button>
        </div>
      ) : (
        <div className="mt-4 space-y-3">
          {reconnect && canConnect && (
            <div>
              <ConnectWithGithub next={here} className="w-full sm:w-auto" />
              <p className="mt-2 max-w-xl text-xs text-pretty text-subtle">
                GitHub asks you to approve access, then sends you back here. Nothing to paste.
              </p>
            </div>
          )}
          <form
            className="flex flex-col gap-2 sm:flex-row"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder={reconnect ? "Or paste a new GitHub token" : "GitHub token, repo scope"}
              className="font-mono"
            />
            <Button type="submit" disabled={busy || token.trim().length < 20} className="sm:w-36">
              {busy ? "Saving…" : "Connect"}
            </Button>
          </form>
          {reconnect && account?.connected && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>
              Disconnect the refused token
            </Button>
          )}
        </div>
      )}
      {account && (reconnect || !account.connected) && (reconnect || !canConnect || showToken) && (
        <div className="mt-2">
          <p className="text-xs text-subtle">
            {reconnect ? "Or make a new token:" : "No token yet?"}{" "}
            <a
              href={NEW_TOKEN_URL}
              target="_blank"
              rel="noreferrer"
              className="text-accent underline underline-offset-2"
            >
              Make one on GitHub
            </a>{" "}
            with the scopes ticked, then paste it here.
          </p>
          <LearnMore label="Only some repositories?">
            <p>
              That token reaches every repository you have. To limit it to some,{" "}
              <a
                href={NEW_FINE_GRAINED_URL}
                target="_blank"
                rel="noreferrer"
                className="text-accent underline underline-offset-2"
              >
                make a fine-grained one
              </a>{" "}
              for those repositories: Contents, Pull requests, Issues and Workflows on Read and
              write; Actions, Checks and Commit statuses on Read.
            </p>
            <p>
              The Bot&apos;s setup checks also read Secrets, Variables and Administration, and say
              so when they cannot. Private repos, push, pull requests and merge all use this token,
              so it needs repo access.
            </p>
          </LearnMore>
          {reconnect && (
            <p className="mt-2">
              <a href="#by-hand" className="text-accent underline underline-offset-2">
                Add the workflow to a repository by hand
              </a>
              , with no token on this account.
            </p>
          )}
        </div>
      )}
      {error && <p className="mt-2 text-sm text-danger">{error}</p>}
    </div>
  );
}
