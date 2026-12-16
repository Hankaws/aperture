import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { useWorkspace } from "@/lib/workspace/store";
import { useProjectFace } from "@/lib/workspace/use-project-face";
import { listPendingEdits } from "@/lib/workspace/edits";
import { pendingForRun } from "@/lib/workspace/copies";
import { languageLabel } from "@/lib/parser/language";
import { useIdeUi } from "@/lib/ui-store";
import { resolveAgentTask } from "@/lib/workspace/agent-task";
import { COMPOSER_CHOICE_EVENT, readComposerChoice, type ComposerChoice } from "@/lib/agent/plan-first";
import { cn } from "@/lib/utils";
import { GithubSendDialog } from "./github-send";
import { PrChecksBadge } from "./pr-checks";
import { HooksBadge } from "./hooks-badge";
import { saveWorkspace } from "./save-hooks";
import { useVisibleBackgroundRuns } from "@/lib/agent/use-background-runs";
import { boardStage, isLive } from "@/lib/agent/background";

function useComposerChoice(): ComposerChoice {
  const [choice, setChoice] = useState<ComposerChoice>("plan");
  useEffect(() => {
    const read = () => setChoice(readComposerChoice());
    read();
    window.addEventListener(COMPOSER_CHOICE_EVENT, read);
    return () => window.removeEventListener(COMPOSER_CHOICE_EVENT, read);
  }, []);
  return choice;
}

export function StatusBar({ aiLabel }: { aiLabel: string }) {
  const fresh = useProjectFace().fresh;
  const activePath = useWorkspace((s) => s.activePath);
  const indexing = useWorkspace((s) => s.indexing);
  const agentRunning = useWorkspace((s) => s.agentRunning);
  const files = useWorkspace((s) => s.fileList);
  const selection = useWorkspace((s) => s.selection);
  const messages = useWorkspace((s) => s.messages);
  const staged = useWorkspace((s) => pendingForRun(listPendingEdits(s.messages), undefined, s.activeCopyId).length);
  const snapshots = useWorkspace((s) => s.checkpoints.length);
  const dirty = useWorkspace((s) => s.dirtyPaths.length);
  const tabNote = useIdeUi((s) => s.tabNote);
  const debug = useIdeUi((s) => s.debug);
  const designOpen = useIdeUi((s) => s.designOpen);
  const captures = useIdeUi((s) => s.captures.length);
  const setHistoryOpen = useIdeUi((s) => s.setHistoryOpen);
  const setHelpOpen = useIdeUi((s) => s.setHelpOpen);
  const choice = useComposerChoice();
  const lang = activePath ? languageLabel(activePath) : "";
  const typeErrors = useIdeUi((s) => s.typeErrors);
  const line = selection && selection.path === activePath ? selection.fromLine : null;
  const fileCount = files.length;
  const github = useWorkspace((s) => s.github);
  const [sendOpen, setSendOpen] = useState(false);
  const background = useVisibleBackgroundRuns();
  const backgroundLive = background.filter(isLive).length;
  const backgroundReady = background.filter((run) => boardStage(run) === "review").length;
  const task = resolveAgentTask({
    running: agentRunning,
    indexing,
    preview: designOpen,
    messages,
  });

  const modeLabel = choice === "ask" ? "Ask" : choice === "plan" ? "Auto · Plan" : "Auto · Edit";
  const modeHint =
    choice === "ask"
      ? "Ask. It waits. Nothing is written. Full access is not on."
      : choice === "plan"
        ? "Auto. It posts a plan and waits for Build it. Nothing lands before Apply. Full access is not on."
        : "Auto. It works in the project and asks before Apply. Full access is not on.";

  function openComposer() {
    useIdeUi.setState({ chatOpen: true, mobilePane: "agent" });
  }

  return (
    <div className="ide-status">
      {sendOpen && <GithubSendDialog onClose={() => setSendOpen(false)} />}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={openComposer}
          className={cn(
            "inline-flex min-w-0 max-w-full items-center gap-1.5 hover:text-fg",
            task.kind === "running" && "shimmer-text",
            task.kind === "awaiting" && "text-ok",
            task.kind === "ready" && "text-fg",
          )}
        >
          <Sparkles className="size-3 shrink-0" />
          <span className="shrink-0">{task.label}</span>
          {task.total > 0 && (
            <span className="shrink-0 tabular-nums text-subtle">
              {task.done}/{task.total}
            </span>
          )}
          {task.detail && <span className="min-w-0 truncate text-subtle">{task.detail}</span>}
        </button>
        {!fresh && (
          <span className="hidden shrink-0 tabular-nums sm:inline">
            {fileCount} {fileCount === 1 ? "file" : "files"}
          </span>
        )}
        {dirty > 0 && (
          <button
            type="button"
            className="hidden shrink-0 text-fg hover:underline sm:inline"
            title="Save unsaved files (Ctrl/⌘+S). Your work is kept in this browser either way."
            aria-label={`Save ${dirty} unsaved ${dirty === 1 ? "file" : "files"}`}
            onClick={() => saveWorkspace()}
          >
            {dirty} unsaved
          </button>
        )}
        {staged > 0 && (
          <button
            type="button"
            className="shrink-0 text-ok hover:text-fg"
            aria-label={`${staged} ${staged === 1 ? "diff" : "diffs"} to review`}
            onClick={() => useIdeUi.setState({ chatOpen: true, mobilePane: "editor" })}
          >
            {staged} {staged === 1 ? "diff" : "diffs"}
          </button>
        )}
        {(backgroundLive > 0 || backgroundReady > 0) && (
          <button
            type="button"
            className={cn("shrink-0 hover:text-fg", backgroundLive > 0 ? "shimmer-text" : "text-ok")}
            onClick={() => useIdeUi.getState().setBoardOpen(true)}
            title="Background runs: open the agent board"
          >
            {backgroundLive > 0 ? `${backgroundLive} in background` : `${backgroundReady} ready to review`}
          </button>
        )}
        {captures > 0 && (
          <button
            type="button"
            className="hidden shrink-0 hover:text-fg sm:inline"
            onClick={() => useIdeUi.setState({ designOpen: true, mobilePane: "editor" })}
          >
            {captures} {captures === 1 ? "note" : "notes"}
          </button>
        )}
        {snapshots > 0 && (
          <button type="button" className="hidden hover:text-fg sm:inline" onClick={() => setHistoryOpen(true)}>
            History
          </button>
        )}
        {tabNote && <span className="hidden min-w-0 truncate text-subtle sm:inline">{tabNote}</span>}
        {debug && <span className="text-warn">Debug</span>}
      </div>
      <div className="flex items-center gap-3">
        <SyncBadge />
        <HooksBadge />
        <PrChecksBadge />
        {github && (
          <button
            type="button"
            className="max-w-36 truncate hover:text-fg"
            aria-label={`Send to GitHub, ${github.owner}/${github.repo}`}
            onClick={() => setSendOpen(true)}
          >
            {github.owner}/{github.repo}
          </button>
        )}
        {line != null && !fresh && <span className="hidden tabular-nums md:inline">Line {line}</span>}
        {lang && !fresh && <span className="hidden md:inline">{lang}</span>}
        {typeErrors !== null && !fresh && (
          <button
            type="button"
            onClick={() => useIdeUi.getState().openProblems()}
            className={cn("hidden hover:text-fg md:inline", typeErrors > 0 ? "text-danger" : "text-subtle")}
            title="TypeScript, in this file. Click for every problem in the project (Ctrl/⌘+Shift+M)."
            aria-label={typeErrors === 0 ? "No type errors. Open every problem in the project." : `${typeErrors} type ${typeErrors === 1 ? "error" : "errors"}. Open every problem in the project.`}
          >
            {typeErrors === 0 ? "No type errors" : `${typeErrors} type ${typeErrors === 1 ? "error" : "errors"}`}
          </button>
        )}
        <span
          className="hidden shrink-0 text-subtle md:inline"
          aria-label={`${modeLabel}. ${modeHint}`}
          title={modeHint}
        >
          {modeLabel}
        </span>
        {/* Signed out, the header and Composer already say where to sign in; a third link says nothing new. */}
        {aiLabel !== "Sign in" && (
          <Link to="/settings" search={{ tab: "models" }} className="max-w-36 truncate hover:text-fg">
            {aiLabel}
          </Link>
        )}
        <button type="button" className="hidden hover:text-fg sm:inline" onClick={() => setHelpOpen(true)}>
          How this works
        </button>
      </div>
    </div>
  );
}

/**
 * What happened to the saved copy.
 *
 * Silent syncing is how a save failure goes unnoticed until the work is gone,
 * so every state says something — including "local", which is the honest label
 * for a signed-out session rather than a reassuring tick.
 */
function SyncBadge() {
  const state = useWorkspace((s) => s.syncState);
  const [resolving, setResolving] = useState(false);

  if (state === "conflict") {
    return (
      <span className="flex items-center gap-1.5 text-warn">
        <span className="hidden sm:inline">Saved elsewhere</span>
        <button
          type="button"
          disabled={resolving}
          className="underline underline-offset-2 hover:text-fg disabled:opacity-60"
          onClick={async () => {
            setResolving(true);
            const { adoptSavedCopy } = await import("@/lib/workspace/sync-controller");
            await adoptSavedCopy();
            setResolving(false);
          }}
        >
          Take saved
        </button>
        <button
          type="button"
          disabled={resolving}
          className="underline underline-offset-2 hover:text-fg disabled:opacity-60"
          onClick={async () => {
            setResolving(true);
            const { overwriteSavedCopy } = await import("@/lib/workspace/sync-controller");
            await overwriteSavedCopy();
            setResolving(false);
          }}
        >
          Keep mine
        </button>
      </span>
    );
  }

  const label =
    state === "saving"
      ? "Saving…"
      : state === "saved"
        ? "Saved"
        : state === "error"
          ? "Not saved"
          : state === "local"
            ? "This browser only"
            : null;
  if (!label) return null;
  return (
    <span
      className={cn("hidden md:inline", state === "error" ? "text-warn" : "text-subtle")}
      title={
        state === "local"
          ? "Sign in to keep this project on your account."
          : state === "error"
            ? "The last save did not go through. Your work is still in this browser."
            : "This project is saved to your account."
      }
    >
      {label}
    </span>
  );
}
