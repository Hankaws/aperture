import { useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { FolderOpen, Github, LoaderCircle } from "lucide-react";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { Input } from "@/components/ui/input";
import {
  importGithubRepo,
  listGithubRepos,
  saveGithubToken,
  clearGithubAccount,
  githubStatus,
  type GithubRepoSummary,
} from "@/lib/github/api";
import { readGithubToken, clearGithubToken, type GithubSource } from "@/lib/github/roundtrip";
import { parseGithubUrl } from "@/lib/github/parse";
import { abortAgent } from "@/lib/agent/run";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { filesFromDataTransfer, importLocalFiles } from "@/lib/workspace/from-local";
import { DEMO_WORKSPACE_NAME } from "@/lib/workspace/demo-name";
import { registerImportHandlers } from "@/lib/workspace/import-bridge";
import type { ImportResult } from "@/lib/workspace/project-files";
import { projectOpen, replaceWords, takeOpenRepo, type KeptBy } from "@/lib/workspace/project";
import { hydrateProjectOnce, projectFaceNow } from "@/lib/workspace/use-project-face";
import { keepOpenProject, useWorkspace } from "@/lib/workspace/store";
import { whoKeepsIt } from "@/lib/workspace/sync-controller";
import { downloadOpenProject } from "@/lib/workspace/download";
import { wordsOf } from "@/lib/ask-server";
import { isSecretPath } from "@/lib/security/redact";
import { useIdeUi } from "@/lib/ui-store";
import { cn } from "@/lib/utils";
import type { TokenLeft } from "@/lib/github/token-left";
import { ConnectWithGithub } from "@/components/site/github-connect";
import { TokenLeftNote } from "@/components/site/token-left-note";
import { useGithubConnectAvailable, useGithubOutcome } from "@/lib/github/connect-hooks";
import { useModal } from "@/components/ui/use-modal";

/** One open in flight, so a strict-mode remount does not fetch the repository twice. */
let openingRepo: string | null = null;

type Pending =
  | {
      kind: "files";
      result: ImportResult;
      source: GithubSource | null;
      current: string;
      next: string;
    }
  | { kind: "repo"; slug: string; current: string; next: string }
  | { kind: "demo"; current: string; next: string }
  | { kind: "link"; slug: string };

function finishImport(result: ImportResult, source?: GithubSource | null) {
  const count = Object.keys(result.files).length;
  if (count === 0) {
    toast.error("No text files found. Binaries and node_modules are skipped.");
    return;
  }
  abortAgent();
  useWorkspace.getState().loadProject(result.name, result.files, source ?? null);
  const extra = [
    result.skipped ? `${result.skipped} skipped` : null,
    result.truncated ? "hit the size cap" : null,
  ]
    .filter(Boolean)
    .join(" · ");
  toast.success(`Opened ${result.name} · ${count} files${extra ? ` · ${extra}` : ""}`);
}

/** The sample project as it was, also over what was tried in it. */
function startDemo() {
  abortAgent();
  useWorkspace.getState().loadDemo();
}

export function OpenProjectHost({ openRepo = null }: { openRepo?: string | null }) {
  const folderRef = useRef<HTMLInputElement>(null);
  const zipRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const githubOpen = useIdeUi((s) => s.githubOpen);
  const setGithubOpen = useIdeUi((s) => s.setGithubOpen);
  const navigate = useNavigate();
  // Back from Connect with GitHub: the dialog opens again, with the account's repositories listed.
  useGithubOutcome(() => setGithubOpen(true));

  function consider(result: ImportResult, source?: GithubSource | null) {
    hydrateProjectOnce();
    const repo = source ? `${source.owner}/${source.repo}` : null;
    const decision = projectOpen(projectFaceNow(), { label: repo ?? result.name, repo });
    if (decision.kind === "keep") {
      toast.success(`${repo} is already open.`);
      return;
    }
    if (decision.kind === "ask") {
      setPending({
        kind: "files",
        result,
        source: source ?? null,
        current: decision.current,
        next: decision.next,
      });
      return;
    }
    finishImport(result, source);
  }

  async function fetchRepo(slug: string) {
    if (openingRepo === slug) return;
    openingRepo = slug;
    setBusy(true);
    try {
      const result = await importGithubRepo({
        data: { url: slug, token: readGithubToken() ?? undefined },
      });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      finishImport(result, result.source);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not open the repository");
    } finally {
      if (openingRepo === slug) openingRepo = null;
      setBusy(false);
    }
  }

  function beginRepo(slug: string, fromLink = false) {
    hydrateProjectOnce();
    const decision = projectOpen(projectFaceNow(), { label: slug, repo: slug }, fromLink);
    if (decision.kind === "keep") {
      toast.success(`${slug} is already open.`);
      return;
    }
    if (decision.kind === "ask") {
      setPending({ kind: "repo", slug, current: decision.current, next: decision.next });
      return;
    }
    if (decision.kind === "confirm") {
      setPending({ kind: "link", slug: decision.next });
      return;
    }
    void fetchRepo(slug);
  }

  useEffect(() => {
    const fromUrl = openRepo;
    const slug = fromUrl ?? takeOpenRepo();
    if (!slug) return;
    if (fromUrl) {
      void navigate({ to: "/app", search: {}, replace: true });
    }
    beginRepo(slug, true);
    // Once per arrival. beginRepo reads the project as it is now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openRepo]);

  useEffect(() => {
    const input = folderRef.current;
    if (input) input.setAttribute("webkitdirectory", "");
  }, []);

  useEffect(() => {
    return registerImportHandlers({
      pickFolder: () => folderRef.current?.click(),
      pickZip: () => zipRef.current?.click(),
      openDemo: () => {
        hydrateProjectOnce();
        const face = projectFaceNow();
        const decision = projectOpen(face, { label: DEMO_WORKSPACE_NAME, repo: null });
        if (decision.kind === "ask" && decision.current !== DEMO_WORKSPACE_NAME)
          setPending({ kind: "demo", current: decision.current, next: decision.next });
        else startDemo();
      },
    });
  }, []);

  const importFiles = useRef<(list: File[], name?: string) => Promise<void>>(async () => {});
  importFiles.current = async (list, name) => {
    if (list.length === 0) return;
    setBusy(true);
    try {
      const result = await importLocalFiles(list, name);
      consider(result);
    } catch (error) {
      toast.error(wordsOf(error, "Could not open files"));
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    function onDragOver(e: DragEvent) {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      const overComposer =
        e.target instanceof Element && Boolean(e.target.closest("[data-drop='composer']"));
      setDragging(!overComposer);
    }
    function onDragLeave(e: DragEvent) {
      if (e.relatedTarget === null) setDragging(false);
    }
    function onDrop(e: DragEvent) {
      if (!e.dataTransfer) return;
      if (e.target instanceof Element && e.target.closest("[data-drop='composer']")) return;
      e.preventDefault();
      setDragging(false);
      void (async () => {
        setBusy(true);
        try {
          const files = await filesFromDataTransfer(e.dataTransfer!);
          await importFiles.current(files);
        } catch (error) {
          toast.error(wordsOf(error, "Drop failed"));
        } finally {
          setBusy(false);
        }
      })();
    }
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return (
    <>
      <input
        ref={folderRef}
        type="file"
        multiple
        className="hidden"
        suppressHydrationWarning
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          void importFiles.current(files);
        }}
      />
      <input
        ref={zipRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        suppressHydrationWarning
        onChange={(e) => {
          const files = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          void importFiles.current(files);
        }}
      />
      {githubOpen && (
        <GithubDialog onClose={() => setGithubOpen(false)} busy={busy} onOpenRepo={beginRepo} />
      )}
      {pending && (
        <ReplaceDialog
          current={pending.kind === "link" ? "" : pending.current}
          next={pending.kind === "link" ? pending.slug : pending.next}
          link={pending.kind === "link"}
          busy={busy}
          onKeep={() => setPending(null)}
          onReplace={() => {
            const chosen = pending;
            setPending(null);
            if (chosen.kind === "demo") startDemo();
            else if (chosen.kind === "files") finishImport(chosen.result, chosen.source);
            else void fetchRepo(chosen.slug);
          }}
        />
      )}
      {(dragging || busy) && (
        <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-list-drop/80">
          <div className="rounded-2xl border border-border bg-elevated px-6 py-5 text-center shadow-[var(--shadow-float)]">
            {busy ? (
              <LoaderCircle className="mx-auto size-5 animate-spin text-muted" />
            ) : (
              <FolderOpen className="mx-auto size-5 text-accent" />
            )}
            <p className="mt-3 text-sm font-medium">
              {busy ? "Indexing…" : "Drop a folder, files, or .zip"}
            </p>
            <p className="mt-1 text-[12px] text-muted">node_modules and binaries are skipped</p>
          </div>
        </div>
      )}
    </>
  );
}

function ReplaceDialog({
  current,
  next,
  link,
  busy,
  onKeep,
  onReplace,
}: {
  current: string;
  next: string;
  /** A link asked, and nothing is open. Nothing is fetched until Open it. */
  link?: boolean;
  busy: boolean;
  onKeep: () => void;
  onReplace: () => void;
}) {
  const modal = useModal<HTMLDivElement>(onKeep);
  const title = useId();
  const thread = useWorkspace((s) => s.messages.length > 0);
  const secrets = useWorkspace((s) => Object.keys(s.files).some(isSecretPath));
  const saving = useWorkspace((s) => s.syncState === "saving");
  // What was typed last is saved before the person is told what goes, and before it can go.
  const [keptBy, setKeptBy] = useState<KeptBy | null>(null);
  useEffect(() => {
    if (link) return;
    let here = true;
    void whoKeepsIt().then((who) => {
      if (!here) return;
      const lost = who === "browser" || who === "unsaved";
      setKeptBy(lost && keepOpenProject() ? "earlier" : who);
    });
    return () => {
      here = false;
    };
  }, [link]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        className="absolute inset-0 bg-bg/70"
        onClick={onKeep}
      />
      <div
        ref={modal.ref}
        {...modal.dialogProps}
        aria-labelledby={title}
        className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-elevated p-4 outline-none"
      >
        <h2 id={title} className="text-base font-medium">
          {link ? "Open this repository?" : "Replace this project?"}
        </h2>
        <p className="mt-2 text-sm text-pretty text-muted" aria-live="polite">
          {link
            ? `A link asked to open ${next}. Nothing is fetched until you say so.`
            : replaceWords({ current, next, thread, secrets }, keptBy, saving)}
        </p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" type="button" onClick={onKeep}>
            {link ? "Don't open" : "Keep this project"}
          </Button>
          {(keptBy === "earlier" || keptBy === "browser" || keptBy === "unsaved") && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              onClick={() => void downloadOpenProject()}
            >
              Download it
            </Button>
          )}
          <Button
            size="sm"
            type="button"
            disabled={busy || (!link && keptBy === null)}
            onClick={onReplace}
          >
            {link ? "Open it" : "Replace it"}
          </Button>
        </div>
      </div>
    </div>
  );
}

function GithubDialog({
  onClose,
  busy,
  onOpenRepo,
}: {
  onClose: () => void;
  busy: boolean;
  onOpenRepo: (slug: string) => void;
}) {
  const { user, isPending } = useCurrentUserState();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [login, setLogin] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [left, setLeft] = useState<TokenLeft | null>(null);
  const [repos, setRepos] = useState<GithubRepoSummary[]>([]);
  const canConnect = useGithubConnectAvailable();
  const [showToken, setShowToken] = useState(false);
  const modal = useModal<HTMLFormElement>(onClose);
  const title = useId();

  useEffect(() => {
    if (!user) return;
    let cancel = false;
    void (async () => {
      let status = await githubStatus();
      if (!status.connected) {
        // A token an older version kept in this browser moves to the account,
        // encrypted, and leaves the browser.
        const local = readGithubToken();
        if (local) {
          const saved = await saveGithubToken({ data: { token: local } });
          if (saved.ok) {
            status = saved;
            clearGithubToken();
          }
        }
      }
      if (cancel) return;
      setLogin(status.connected ? status.login : null);
      if (!status.connected) return;
      const listed = await listGithubRepos({ data: {} });
      if (!cancel && listed.ok) setRepos(listed.repos);
    })();
    return () => {
      cancel = true;
    };
  }, [user]);

  async function disconnect() {
    setLeaving(true);
    setError(null);
    try {
      const next = await clearGithubAccount();
      clearGithubToken();
      setLogin(null);
      setLeft(next.left ?? null);
      setRepos([]);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not disconnect.");
    } finally {
      setLeaving(false);
    }
  }

  async function submit() {
    if (!user) return;
    const parsed = parseGithubUrl(url);
    if (!parsed) {
      setError("Use owner/repo or a github.com URL.");
      return;
    }
    setError(null);
    onClose();
    onOpenRepo(`${parsed.owner}/${parsed.repo}`);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center px-4">
      <button
        type="button"
        aria-label="Close"
        tabIndex={-1}
        className="absolute inset-0 bg-bg/70"
        onClick={onClose}
      />
      <form
        ref={modal.ref}
        {...modal.dialogProps}
        aria-labelledby={title}
        className="relative z-10 w-full max-w-md rounded-2xl border border-border bg-elevated p-4 outline-none"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-center gap-2">
          <Github className="size-4" aria-hidden />
          <h2 id={title} className="text-base font-medium">
            Open a GitHub repo
          </h2>
        </div>
        <p className="mt-1 text-sm text-muted">
          {login
            ? `Signed in to GitHub as ${login}. Private repos are in the list. Push and merge use this account.`
            : "Public repos open with the link. Connect GitHub to open a private repo and send changes back."}
        </p>
        {!isPending && !user ? (
          <div className="mt-4">
            <p className="text-sm text-muted">
              Sign in so imports count against your account, not a shared quota.
            </p>
            <Link
              to="/login"
              search={{ next: "/app" }}
              className={cn(buttonVariants({ size: "sm" }), "mt-3")}
            >
              Sign in
            </Link>
          </div>
        ) : (
          <>
            <Input
              autoFocus
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="facebook/react or https://github.com/owner/repo"
              className="mt-4 font-mono text-[13px]"
            />
            {login ? (
              <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-muted">
                <span>GitHub is saved on this account, not in the project.</span>
                <button
                  type="button"
                  className="shrink-0 hover:text-fg"
                  disabled={leaving}
                  onClick={() => void disconnect()}
                >
                  {leaving ? "Disconnecting…" : "Disconnect"}
                </button>
              </div>
            ) : canConnect && !showToken ? (
              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1">
                <ConnectWithGithub next="/app" />
                <button
                  type="button"
                  onClick={() => setShowToken(true)}
                  className="inline-flex min-h-6 items-center text-[12px] text-muted underline-offset-2 hover:text-fg hover:underline"
                >
                  Or paste a token
                </button>
              </div>
            ) : (
              <div className="mt-3 flex gap-2">
                <Input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder="GitHub token, repo scope"
                  autoComplete="off"
                  className="font-mono text-[13px]"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  disabled={!token.trim()}
                  onClick={() => {
                    void (async () => {
                      const saved = await saveGithubToken({ data: { token } });
                      if (!saved.ok) {
                        setError(saved.error);
                        return;
                      }
                      setToken("");
                      setLeft(null);
                      setLogin(saved.login);
                      setError(null);
                      const listed = await listGithubRepos({ data: {} });
                      if (listed.ok) setRepos(listed.repos);
                    })();
                  }}
                >
                  Connect
                </Button>
              </div>
            )}
            {!login && (!canConnect || showToken) && (
              <p className="mt-1.5 text-xs text-subtle">
                No token yet?{" "}
                <a
                  href="https://github.com/settings/tokens/new?scopes=repo&description=Aperture"
                  target="_blank"
                  rel="noreferrer"
                  className="text-accent hover:underline"
                >
                  Make one on GitHub
                </a>{" "}
                with the repo scope ticked, then paste it here.
              </p>
            )}
            {left && <TokenLeftNote left={left} className="mt-3" />}
            {repos.length > 0 && (
              <ul className="mt-3 max-h-36 overflow-y-auto rounded-md border border-border">
                {repos.map((repo) => (
                  <li key={repo.fullName}>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left font-mono text-[12px] hover:bg-elevated"
                      onClick={() => setUrl(repo.fullName)}
                    >
                      <span className="truncate">{repo.fullName}</span>
                      {repo.private && <span className="shrink-0 text-subtle">private</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {error && <p className="mt-2 text-sm text-danger">{error}</p>}
            <div className="mt-4 flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={onClose} type="button">
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={busy || !url.trim()}>
                {busy ? "Opening…" : "Open repo"}
              </Button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
