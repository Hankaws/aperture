import { useState } from "react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { Sparkles } from "lucide-react";
import { useWorkspace } from "@/lib/workspace/store";
import { useProjectFace } from "@/lib/workspace/use-project-face";
import { listPendingEdits } from "@/lib/workspace/edits";
import { pendingForRun } from "@/lib/workspace/copies";
import { languageLabel } from "@/lib/parser/language";
import { useIdeUi } from "@/lib/ui-store";
import { resolveAgentTask } from "@/lib/workspace/agent-task";
import { cn } from "@/lib/utils";
import { PrChecksBadge } from "./pr-checks";
import { HooksBadge } from "./hooks-badge";
import { useVisibleBackgroundRuns } from "@/lib/agent/use-background-runs";
import { boardStage, isLive } from "@/lib/agent/background";

export function StatusBar({ aiLabel }: { aiLabel: string }) {
  const fresh = useProjectFace().fresh;
  const activePath = useWorkspace((s) => s.activePath);
  const indexing = useWorkspace((s) => s.indexing);
  const agentRunning = useWorkspace((s) => s.agentRunning);
  const files = useWorkspace((s) => s.fileList);
  const selection = useWorkspace((s) => s.selection);
  const messages = useWorkspace((s) => s.messages);
  const staged = useWorkspace(
    (s) => pendingForRun(listPendingEdits(s.messages), undefined, s.activeCopyId).length,
  );
  const snapshots = useWorkspace((s) => s.checkpoints.length);
  const dirty = useWorkspace((s) => s.dirtyPaths.length);
  const tabNote = useIdeUi((s) => s.tabNote);
  const debug = useIdeUi((s) => s.debug);
  const designOpen = useIdeUi((s) => s.designOpen);
  const captures = useIdeUi((s) => s.captures.length);
  const setHistoryOpen = useIdeUi((s) => s.setHistoryOpen);
  const setHelpOpen = useIdeUi((s) => s.setHelpOpen);
  const lang = activePath ? languageLabel(activePath) : "";
  const typeErrors = useIdeUi((s) => s.typeErrors);
  const line = selection && selection.path === activePath ? selection.fromLine : null;
  const fileCount = files.length;
  const github = useWorkspace((s) => s.github);
  const setSendOpen = useIdeUi((s) => s.setSendOpen);
  const background = useVisibleBackgroundRuns();
  const backgroundLive = background.filter(isLive).length;
  const backgroundReady = background.filter((run) => boardStage(run) === "review").length;
  const task = resolveAgentTask({
    running: agentRunning,
    indexing,
    preview: designOpen,
    messages,
  });

  function openComposer() {
    useIdeUi.setState({ chatOpen: true, mobilePane: "agent" });
  }

  return (
    <div className="ide-status">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={openComposer}
          className={cn(
            "inline-flex max-w-full items-center gap-1.5 hover:text-fg",
            // Only its detail can be cut short: without one, it would run into what is beside it.
            task.detail ? "min-w-0" : "shrink-0",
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
          <span
            className="hidden shrink-0 text-fg sm:inline"
            title="Edited since you last saved (Ctrl/⌘+S runs its save hooks). Your work is kept in this browser either way."
          >
            {dirty} edited
          </span>
        )}
        {staged > 0 && (
          <button
            type="button"
            className="shrink-0 text-ok hover:text-fg"
            onClick={() => useIdeUi.setState({ chatOpen: true, mobilePane: "editor" })}
          >
            {staged} {staged === 1 ? "diff" : "diffs"}
          </button>
        )}
        {(backgroundLive > 0 || backgroundReady > 0) && (
          <button
            type="button"
            className={cn(
              "shrink-0 hover:text-fg",
              backgroundLive > 0 ? "shimmer-text" : "text-ok",
            )}
            onClick={() => useIdeUi.getState().setBoardOpen(true)}
            title="Background runs: open the agent board"
          >
            {backgroundLive > 0
              ? `${backgroundLive} in background`
              : `${backgroundReady} ready to review`}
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
          <button
            type="button"
            className="hidden hover:text-fg sm:inline"
            onClick={() => setHistoryOpen(true)}
          >
            History
          </button>
        )}
        {tabNote && (
          <span className="hidden min-w-0 truncate text-subtle sm:inline">{tabNote}</span>
        )}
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
            onClick={() => setSendOpen(true)}
          >
            {github.owner}/{github.repo}
          </button>
        )}
        {line != null && !fresh && (
          <span className="hidden tabular-nums md:inline">Line {line}</span>
        )}
        {lang && !fresh && <span className="hidden md:inline">{lang}</span>}
        {typeErrors !== null && !fresh && (
          <button
            type="button"
            onClick={() => useIdeUi.getState().openProblems()}
            className={cn(
              "hidden hover:text-fg md:inline",
              typeErrors > 0 ? "text-danger" : "text-subtle",
            )}
            title="TypeScript, in this file. Click for every problem in the project (Ctrl/⌘+Shift+M)."
          >
            {typeErrors === 0
              ? "No type errors"
              : `${typeErrors} type ${typeErrors === 1 ? "error" : "errors"}`}
          </button>
        )}
        <span
          className="hidden shrink-0 text-subtle md:inline"
          title="Composer waits for Build it, and a background run for you to open it. Nothing is applied until you Apply."
        >
          You apply
        </span>
        {/* Signed out, the header and Composer already say where to sign in; a third link says nothing new. */}
        {aiLabel !== "Sign in" && (
          <Link
            to="/settings"
            search={{ tab: "models" }}
            // On a phone the repository needs the room, and the model stands above Composer's box.
            className={cn("max-w-36 truncate hover:text-fg", github && "max-sm:hidden")}
          >
            {aiLabel}
          </Link>
        )}
        <button
          type="button"
          className="hidden hover:text-fg sm:inline"
          onClick={() => setHelpOpen(true)}
        >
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
            try {
              const { adoptSavedCopy } = await import("@/lib/workspace/sync-controller");
              await adoptSavedCopy();
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "Could not resolve the conflict.",
              );
            } finally {
              setResolving(false);
            }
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
            try {
              const { overwriteSavedCopy } = await import("@/lib/workspace/sync-controller");
              await overwriteSavedCopy();
            } catch (error) {
              toast.error(
                error instanceof Error ? error.message : "Could not resolve the conflict.",
              );
            } finally {
              setResolving(false);
            }
          }}
        >
          Keep mine
        </button>
      </span>
    );
  }

  // On a phone too: that is where a connection drops, and nothing else there says it.
  if (state === "error") {
    return (
      <button
        type="button"
        className="shrink-0 text-warn hover:text-fg"
        title="The last save did not go through. Your work is still in this browser. Click to try again."
        onClick={async () => {
          const { retryWorkspaceSave } = await import("@/lib/workspace/sync-controller");
          await retryWorkspaceSave(true);
        }}
      >
        Not saved
      </button>
    );
  }

  const label =
    state === "saving"
      ? "Saving…"
      : state === "saved"
        ? "Saved"
        : state === "local"
          ? "This browser only"
          : null;
  if (!label) return null;
  return (
    <span
      className="hidden text-subtle md:inline"
      title={
        state === "local"
          ? "Sign in to keep this project on your account."
          : state === "saving"
            ? "Your last edits are on their way to your account."
            : "This project is saved to your account."
      }
    >
      {label}
    </span>
  );
}
