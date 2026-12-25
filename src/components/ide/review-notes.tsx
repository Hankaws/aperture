import { MessageSquare, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { basename } from "@/lib/utils";
import { noteLine } from "@/lib/workspace/diff-notes";
import { pressedAgain } from "@/lib/workspace/pressed-again";
import { useWorkspace } from "@/lib/workspace/store";
import type { ProposedEdit } from "@/lib/workspace/types";

const MARK = { add: "+", del: "−", eq: "" } as const;

/**
 * What the notes on a waiting change say. Apply waits for each of them, so they are read here, over the
 * change, and dismissed one by one. Dismiss notes, below, takes all of them.
 */
export function ReviewNotes({
  edits,
  onOpen,
}: {
  edits: ProposedEdit[];
  /** Opens the file, at the note's line when it is still there. */
  onOpen: (path: string, line?: number) => void;
}) {
  const dismissNote = useWorkspace((s) => s.dismissNote);
  const rows = edits.flatMap((edit) => (edit.notes ?? []).map((note) => ({ edit, note })));
  if (rows.length === 0) return null;
  return (
    <ul
      aria-label="Notes to read"
      className="max-h-40 overflow-y-auto border-b border-border px-1.5 py-1"
    >
      {rows.map(({ edit, note }) => (
        <li
          key={`${edit.id} ${note.id}`}
          data-note={edit.path}
          className="flex items-start gap-1.5 px-1 py-0.5"
        >
          <MessageSquare className="mt-1.5 size-3.5 shrink-0 text-accent" aria-hidden />
          <button
            type="button"
            className="group min-w-0 flex-1 py-1 text-left text-[13px] leading-snug text-fg"
            onClick={() => onOpen(edit.path, noteLine(edit, note))}
          >
            <span className="group-hover:underline">
              <span className="font-mono text-[12px]">{basename(edit.path)}</span>: {note.text}
            </span>
            {note.excerpt.trim() && (
              <span className="block truncate font-mono text-[12px] text-muted">
                {MARK[note.type]} {note.excerpt.trim()}
              </span>
            )}
          </button>
          {note.confidence !== undefined && (
            <span
              className="mt-1 shrink-0 font-mono text-xs text-muted"
              title="How sure the review was"
            >
              {Math.round(note.confidence * 100)}%
            </span>
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="size-7 shrink-0 pointer-coarse:size-11"
            aria-label={`Dismiss this note on ${basename(edit.path)}`}
            title="Dismiss this note"
            onClick={() => pressedAgain() || dismissNote(edit.id, note.id)}
          >
            <X className="size-3.5" />
          </Button>
        </li>
      ))}
    </ul>
  );
}
