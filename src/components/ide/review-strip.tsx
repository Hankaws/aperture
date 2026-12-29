import { useContext, useMemo } from "react";
import { createPortal } from "react-dom";
import { useShallow } from "zustand/react/shallow";
import {
  Check,
  FileDiff,
  LoaderCircle,
  MessageSquare,
  RotateCw,
  Sparkles,
  Undo2,
  X,
} from "lucide-react";
import { diffStats } from "@/lib/agent/apply-edit";
import { Button } from "@/components/ui/button";
import { basename, cn, modSymbol } from "@/lib/utils";
import { useIdeUi } from "@/lib/ui-store";
import { activeCopyOf, copyName, dropNote, openCopyIds } from "@/lib/workspace/copies";
import { editsUnderCheck } from "@/lib/workspace/edits";
import { needsTheRest } from "@/lib/workspace/preview-check";
import { pressedAgain } from "@/lib/workspace/pressed-again";
import { notesOn } from "@/lib/workspace/diff-notes";
import { downloadDiffReport, filesFromEdits } from "@/lib/workspace/diff-report";
import { lineOfIssue } from "@/lib/editor/issue-line";
import { useWorkspace } from "@/lib/workspace/store";
import {
  applyAnywayQuestion,
  applyBlockReason,
  applyLabel,
  pictureOf,
  type Verdict,
} from "@/lib/workspace/verdict";
import { ApplyOverride } from "@/lib/workspace/apply-override";
import { useCurrentUser } from "@/lib/auth/use-current-user";

/** How the headline looks: a red row that came in before the rest still reads as checking, not as a verdict. */
function verdictLook(verdict: Verdict): Verdict["state"] | "open" {
  // Lines still to be chosen: the checks ran with the change's lines only, so it does not look open-but-checked.
  if (verdict.state === "choose") return "choose";
  if (verdict.open) return "open";
  return verdict.state === "held" && !verdict.settled ? "checking" : verdict.state;
}
import { ApplyDockContext } from "./apply-dock";
import { CheckPictureRow } from "./check-picture";
import { CheckResults, type HeldActions } from "./check-results";
import { MoreBelowHint } from "./more-below-hint";
import { ReviewNotes } from "./review-notes";
import { useMoreBelow } from "./use-more-below";

const VERDICT_ICON = {
  safe: Check,
  open: MessageSquare,
  choose: FileDiff,
  held: X,
  checking: LoaderCircle,
  reload: RotateCw,
};
const VERDICT_INK = {
  safe: "text-ok",
  open: "text-fg",
  choose: "text-fg",
  held: "text-danger",
  checking: "text-fg",
  reload: "text-fg",
};

/**
 * The verdict and the one Apply, pinned under the code on a phone, so the
 * check rows can fold away and Apply stays in reach while the diff scrolls.
 * The same button as the one beside the diff on a wider screen, which hides
 * there.
 */
function ApplyDock({
  verdict,
  label,
  drops,
  blocked,
  onApply,
  onSendBack,
}: {
  verdict: Verdict;
  label: string;
  drops: string | null;
  blocked: string | null;
  onApply: () => void;
  /** Held: the one thing to do is send it back, so that replaces a greyed-out Apply. */
  onSendBack?: () => void;
}) {
  const look = verdictLook(verdict);
  const Icon = VERDICT_ICON[look];
  return (
    <div
      className="flex items-center gap-2 border-t border-border bg-elevated px-3 py-2"
      aria-label="Verdict and Apply"
      role="group"
    >
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "flex items-start gap-1.5 text-[13px] leading-tight font-medium",
            VERDICT_INK[look],
          )}
        >
          <Icon
            className={cn("mt-px size-3.5 shrink-0", look === "checking" && "animate-spin")}
            aria-hidden
          />
          <span className="line-clamp-2">{verdict.headline}</span>
        </p>
        {blocked && !onSendBack && <p className="truncate text-xs text-muted">{blocked}</p>}
        {drops && !blocked && <p className="line-clamp-2 text-xs text-muted">{drops}</p>}
      </div>
      {onSendBack ? (
        <Button size="sm" className="h-11 shrink-0 px-4" data-send-back="dock" onClick={onSendBack}>
          <Undo2 className="size-3.5" />
          Send back
        </Button>
      ) : (
        <Button
          size="sm"
          className="h-11 shrink-0 px-4"
          disabled={blocked !== null}
          data-apply="dock"
          onClick={onApply}
        >
          <Check className="size-3.5" />
          {label}
        </Button>
      )}
    </div>
  );
}

/**
 * The answer first: one sentence that says whether the change is safe, then
 * the one Apply. The check rows under it are the evidence for the sentence.
 */
function VerdictBar({
  verdict,
  fileCount,
  drops,
  noteCount,
  clashCount,
  running,
  checkState,
  onApply,
  onRejectAll,
  onDismissNotes,
  onReport,
  onApplyAnyway,
  override,
  next,
}: {
  verdict: Verdict;
  fileCount: number;
  /** What goes when this change is applied, said beside the button that does it. */
  drops: string | null;
  noteCount: number;
  /** Files in which both the person and the change have the same lines, still to be picked. */
  clashCount: number;
  running: boolean;
  checkState: "running" | "clear" | "failed" | undefined;
  onApply: () => void;
  onRejectAll: () => void;
  onDismissNotes: () => void;
  onReport: () => void;
  onApplyAnyway: () => void;
  /** Signed in: Apply anyway is offered. The signed-out demo leaves it out, so a red check is a hard stop. */
  override: boolean;
  next: HeldActions;
}) {
  const waits = { agentRunning: running, notes: noteCount, clashes: clashCount };
  const blocked = applyBlockReason({ ...waits, checks: checkState });
  // What a red check is kept with, but not without: an open note or choice.
  const open = applyBlockReason({ ...waits, checks: "clear" });
  const look = verdictLook(verdict);
  const Icon = VERDICT_ICON[look];
  const bar = useContext(ApplyDockContext);
  // With checks to load again there is no Apply yet, and what to do instead is said up here, on a phone too.
  const dock = next.reload ? null : bar;
  const label = applyLabel(fileCount, drops !== null);
  // Held, with a way forward: Send back leads, Make it a check is a real button beside it, and
  // Apply anyway is a quiet override that asks once. One primary action instead of three.
  const held = verdict.state === "held" && next.sendBack !== undefined;
  const sub = [
    `${fileCount} ${fileCount === 1 ? "file" : "files"} staged${running ? " · still writing" : ""}`,
    clashCount > 0 ? `${clashCount} ${clashCount === 1 ? "needs" : "need"} a choice` : "",
    noteCount > 0 ? `${noteCount} ${noteCount === 1 ? "note" : "notes"}` : "",
    verdict.detail,
  ].filter(Boolean);
  return (
    // The verdict is the answer to "can I keep this?", so it is the largest thing in the strip, and the strip
    // sits above the code (it does not scroll with it), so the verdict stays in view while the diff scrolls.
    <div
      className="z-10 mb-1.5 flex md:sticky md:top-0 flex-wrap items-center gap-x-2 gap-y-1.5 bg-elevated"
      data-verdict-bar
    >
      {/* Held, or with Dismiss notes among them, the actions take a row of their own under the sentence, so it keeps one line. */}
      <div className={cn("min-w-0 basis-full", !held && noteCount === 0 && "sm:flex-1 sm:basis-0")}>
        <p
          role="status"
          className={cn(
            // On a phone the bar under the code shows the headline; this copy stays for screen readers.
            "flex items-center gap-2 text-[17px] leading-snug font-semibold tracking-tight",
            dock && "max-md:sr-only",
            VERDICT_INK[look],
          )}
        >
          <Icon
            className={cn("size-5 shrink-0", look === "checking" && "animate-spin")}
            aria-hidden
          />
          {verdict.headline}
        </p>
        <p className={cn("mt-0.5 text-[13px] leading-snug text-muted", dock && "max-md:sr-only")}>
          {sub.join(" · ")}
        </p>
        {drops && (
          <p
            className={cn("mt-0.5 text-[13px] leading-snug text-fg", dock && "max-md:sr-only")}
            data-drops
          >
            {drops}
          </p>
        )}
        <CheckPictureRow picture={pictureOf(verdict)} className="mt-2" />
      </div>
      <Button size="sm" variant="ghost" className="h-8 px-2" onClick={onReport}>
        <FileDiff className="size-3.5" />
        Report
      </Button>
      {noteCount > 0 && (
        <Button size="sm" variant="ghost" className="h-8 px-2" onClick={onDismissNotes}>
          <MessageSquare className="size-3.5" />
          Dismiss notes
        </Button>
      )}
      <Button size="sm" variant="ghost" className="h-8 px-2" onClick={onRejectAll}>
        <X className="size-3.5" />
        Reject all
      </Button>
      {held ? (
        <>
          {override && (
            <Button
              size="sm"
              variant="ghost"
              className="h-8 px-2 text-muted"
              disabled={open !== null}
              title={open ?? "Keep the change with its failing checks"}
              data-apply="anyway"
              onClick={() => {
                if (window.confirm(applyAnywayQuestion(verdict.failed, drops))) onApplyAnyway();
              }}
            >
              Apply anyway…
            </Button>
          )}
          {/* Until the last check is in, hold Make it a check's place so the row does not shift when it arrives. */}
          {!next.makeCheck && !verdict.settled && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 px-3 pointer-coarse:h-11"
              disabled
              data-make-check="pending"
              title="Waits for the last check"
            >
              <Sparkles className="size-3.5 text-accent" />
              Make it a check
            </Button>
          )}
          {next.makeCheck && (
            <Button
              size="sm"
              variant="outline"
              className="h-8 px-3 pointer-coarse:h-11"
              data-make-check
              title="Ask Composer to write a project check that catches this mistake from now on, here and in Agent Check."
              onClick={next.makeCheck}
            >
              <Sparkles className="size-3.5 text-accent" />
              Make it a check
            </Button>
          )}
          <Button
            size="sm"
            className={cn("ml-auto h-8 px-3 pointer-coarse:h-11", dock && "max-md:hidden")}
            data-send-back="primary"
            onClick={next.sendBack}
          >
            <Undo2 className="size-3.5" />
            Send back
          </Button>
        </>
      ) : next.reload ? (
        <Button size="sm" className="ml-auto h-8 px-3 pointer-coarse:h-11" onClick={next.reload}>
          <RotateCw className="size-3.5" />
          Reload the page
        </Button>
      ) : (
        <Button
          size="sm"
          // With the phone's bar under the code, this one hides there: one Apply on screen.
          className={cn("ml-auto h-8 px-3 pointer-coarse:h-11", dock && "max-md:hidden")}
          disabled={blocked !== null}
          title={blocked ?? `${modSymbol()}+Enter`}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          data-apply="primary"
          onClick={onApply}
        >
          <Check className="size-3.5" />
          {label}
        </Button>
      )}
      {dock &&
        createPortal(
          <ApplyDock
            verdict={verdict}
            label={label}
            drops={drops}
            blocked={blocked}
            onApply={onApply}
            onSendBack={held ? next.sendBack : undefined}
          />,
          dock,
        )}
    </div>
  );
}

export function ReviewStrip() {
  const messages = useWorkspace((s) => s.messages);
  const activePath = useWorkspace((s) => s.activePath);
  const running = useWorkspace((s) => s.agentRunning);
  const name = useWorkspace((s) => s.name);
  const applyEdit = useWorkspace((s) => s.applyEdit);
  const rejectEdit = useWorkspace((s) => s.rejectEdit);
  const applyAllPending = useWorkspace((s) => s.applyAllPending);
  const rejectAllPending = useWorkspace((s) => s.rejectAllPending);
  const clearPendingNotes = useWorkspace((s) => s.clearPendingNotes);
  const settleClash = useWorkspace((s) => s.settleClash);
  const openFile = useWorkspace((s) => s.openFile);
  const files = useWorkspace((s) => s.files);
  const copies = useWorkspace((s) => s.copies);
  const activeCopyId = useWorkspace((s) => s.activeCopyId);
  const setActiveCopy = useWorkspace((s) => s.setActiveCopy);
  // The same list until one of its rows changes: typing in another file leaves what follows from it alone.
  const rows = useWorkspace(useShallow(editsUnderCheck));
  // Rows that only work with the rest of the change: their own Apply waits for the whole.
  const together = useMemo(
    () => new Map(rows.map((edit) => [edit.id, needsTheRest(files, edit, rows)])),
    [files, rows],
  );
  const verify = useMemo(() => {
    const ids = new Set(rows.map((edit) => edit.id));
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const message = messages[i]!;
      if (message.edits?.some((edit) => ids.has(edit.id))) return message.verify ?? null;
    }
    return null;
  }, [messages, rows]);
  const noteCount = notesOn(rows);
  const clashes = rows.flatMap(({ id, path, clash }) => (clash ? [{ id, path, ...clash }] : []));
  const openIds = openCopyIds(messages.flatMap((m) => m.edits ?? []));
  const checkState = useIdeUi((s) => s.checkHint?.state);
  const override = ApplyOverride.offered(useCurrentUser());
  const shownCopy = activeCopyOf(openIds, activeCopyId);
  const drops = useWorkspace(dropNote);
  // Capped on a phone, the strip says what is below its edge instead of leaving a cut-off row as the only sign.
  const below = useMoreBelow();
  if (rows.length === 0) return null;

  function jump(path: string, detail?: string, at?: number) {
    openFile(path);
    const line = at ?? (detail ? lineOfIssue(detail) : null);
    if (line) useIdeUi.getState().setReveal({ path, line });
    useIdeUi.getState().setMobilePane("editor");
    if (useIdeUi.getState().designOpen) useIdeUi.getState().setCodePeek(true);
  }

  return (
    // On a phone the strip is capped and scrolls on its own: uncapped, a red result (verdict actions, three
    // rows, the guide, the legend) pushed the code to a single line and the Apply/Send back bar off the
    // bottom, under the tab bar. On a short phone 44dvh still left the code a line or two, so the cap also
    // leaves 26.25rem for the rest of the screen, more where Composer lies over the code, and never
    // goes under 9rem.
    <div
      ref={below.ref}
      data-review-strip
      className="border-b border-border bg-elevated max-md:max-h-[max(9rem,min(44dvh,calc(100dvh-26.25rem),calc(100dvh-20.5rem-var(--pill,0px))))] max-md:overflow-y-auto max-md:overscroll-contain"
    >
      {openIds.length > 1 && (
        <div className="flex gap-1 overflow-x-auto px-2.5 pt-1.5">
          {openIds.map((id) => {
            const label = copyName({ messages, copies }, id);
            const on = id === shownCopy;
            return (
              <button
                key={id ?? "base"}
                type="button"
                onClick={() => setActiveCopy(id)}
                className={cn(
                  "h-6 shrink-0 rounded-md border px-2 text-xs",
                  on
                    ? "border-border bg-bg text-fg"
                    : "border-transparent text-subtle hover:text-fg",
                )}
                aria-pressed={on}
              >
                {label}
              </button>
            );
          })}
        </div>
      )}
      {/* First, since Apply waits for it and a phone shows only the top of the strip. */}
      {clashes.length > 0 && (
        <ul
          aria-label="Lines to choose"
          className="max-h-40 overflow-y-auto border-b border-border px-1.5 py-1"
        >
          {clashes.map((clash) => (
            <li
              key={clash.id}
              data-clash={clash.path}
              className="flex flex-wrap items-center justify-end gap-x-1 gap-y-0.5 px-1 py-0.5"
            >
              <button
                type="button"
                className="min-w-48 flex-1 py-1 text-left text-[13px] leading-snug text-fg hover:underline"
                onClick={() => jump(clash.path, undefined, clash.line)}
              >
                <span className="font-mono text-[12px]">{basename(clash.path)}</span> {clash.text}.
              </button>
              <span className="flex gap-1">
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 pointer-coarse:h-11"
                  title="Keep your version here, not the change's"
                  onClick={() => settleClash(clash.id, "mine")}
                >
                  Keep mine
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2 pointer-coarse:h-11"
                  title="Take the change's version here, not yours"
                  onClick={() => settleClash(clash.id, "change")}
                >
                  Use the change
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <ReviewNotes edits={rows} onOpen={(path, line) => jump(path, undefined, line)} />
      <CheckResults
        files={files}
        edits={rows}
        verify={verify}
        onOpen={jump}
        header={(verdict, next) => (
          <VerdictBar
            verdict={verdict}
            next={next}
            fileCount={rows.length}
            drops={drops}
            noteCount={noteCount}
            clashCount={clashes.length}
            running={running}
            checkState={checkState}
            onApply={() => pressedAgain() || applyAllPending()}
            onApplyAnyway={() => pressedAgain() || applyAllPending({ anyway: true })}
            override={override}
            onRejectAll={() => pressedAgain() || rejectAllPending()}
            onDismissNotes={() => rows.forEach((edit) => clearPendingNotes(edit.id))}
            onReport={() =>
              downloadDiffReport({
                title: rows[0]?.description || "Staged diffs",
                workspace: name,
                files: filesFromEdits(rows),
              })
            }
          />
        )}
      />
      <ul className="max-h-28 overflow-y-auto border-t border-border">
        {rows.map((edit) => {
          const stats = diffStats(edit.oldText, edit.newText);
          const active = edit.path === activePath;
          const blocked = (edit.notes?.length ?? 0) > 0;
          const waits =
            applyBlockReason({
              agentRunning: running,
              checks: checkState,
              notes: 0,
              clashes: edit.clash ? 1 : 0,
            }) ?? together.get(edit.id);
          return (
            // The open file's row: the page colour and an accent edge, not bg-list-selected, on which the row's
            // small grey and green text fell under 4.5:1 in the light theme.
            <li
              key={edit.id}
              data-strip-file
              className={cn(
                "flex items-center gap-1 px-1.5",
                active && "bg-bg shadow-[inset_2px_0_0_var(--color-accent)]",
              )}
              aria-current={active ? "true" : undefined}
            >
              <button
                type="button"
                className="flex min-w-0 flex-1 items-center gap-2 px-1 py-1.5 text-left"
                onClick={() => jump(edit.path)}
              >
                <span
                  className={cn(
                    "truncate font-mono text-[12px]",
                    active ? "text-fg" : "text-muted",
                  )}
                >
                  {basename(edit.path)}
                </span>
                {/* A move is two rows with one name: say which one goes and which one comes. */}
                {edit.deleted ? (
                  <span className="shrink-0 text-xs text-subtle">removed</span>
                ) : (
                  files[edit.path] === undefined && (
                    <span className="shrink-0 text-xs text-subtle">new file</span>
                  )
                )}
                <span className="hidden truncate text-xs text-subtle sm:inline">
                  {edit.description}
                </span>
                {blocked && (
                  <span className="flex shrink-0 items-center gap-0.5 text-xs text-accent">
                    <MessageSquare className="size-3" />
                    {edit.notes?.length}
                  </span>
                )}
                <span className="ml-auto shrink-0 font-mono text-xs tabular-nums text-ok">
                  +{stats.added}
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-danger">
                  −{stats.removed}
                </span>
              </button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-7"
                aria-label={`Reject ${edit.path}`}
                onClick={() => rejectEdit(edit.id)}
              >
                <X className="size-3.5" />
              </Button>
              {blocked ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-7 px-2"
                  onClick={() => clearPendingNotes(edit.id)}
                >
                  Dismiss
                </Button>
              ) : (
                // The one Apply is in the verdict above. With several files, this applies just this one.
                rows.length > 1 && (
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-7 px-2"
                    disabled={!!waits}
                    title={waits ?? undefined}
                    onClick={() => applyEdit(edit)}
                  >
                    Apply only this
                  </Button>
                )
              )}
            </li>
          );
        })}
      </ul>
      <MoreBelowHint more={below.more} onMore={below.scrollMore} />
    </div>
  );
}
