import type { ChatMessage, ProposedEdit } from "./types";
import { pendingForRun } from "./copies.ts";
import { fitEdits, type FittedEdit } from "./fit.ts";
import { mergeThree } from "./merge3.ts";

export function listPendingEdits(messages: ChatMessage[]): ProposedEdit[] {
  const out: ProposedEdit[] = [];
  for (const message of messages) {
    for (const edit of message.edits ?? []) {
      if (edit.status === "pending") out.push(edit);
    }
  }
  return out;
}

/** A staged edit that came back from a turn as it was sent. */
function sentBack(edit: ProposedEdit, sent: ProposedEdit[]): boolean {
  return sent.some((s) => s.id === edit.id && s.path === edit.path && s.newText === edit.newText);
}

/**
 * A follow-up reply's edits, minus those that came back as they were sent: a
 * follow-up turn is sent the staged edits and returns them. Each is on an earlier
 * reply, where it may have been applied or rejected since.
 */
export function withoutUnchanged(edits: ProposedEdit[], sent: ProposedEdit[]): ProposedEdit[] {
  return edits.filter((edit) => !sentBack(edit, sent));
}

/**
 * Names a reply's edits, so no two in a chat share an id: every turn numbers its
 * own from one, and a second change to a file came back under the id of the first,
 * decided long ago, so its Apply and Reject did nothing. An edit that was sent and
 * comes back unchanged keeps its id. Make one per turn: it gives an edit the same
 * name in every update of that turn.
 */
export function ownEditIds(
  turnId: string,
  sent: ProposedEdit[] = [],
): (edits: ProposedEdit[]) => ProposedEdit[] {
  const names = new Map<string, string>();
  return (edits) =>
    edits.map((edit) => {
      if (sentBack(edit, sent)) return edit;
      const id = names.get(edit.id) ?? `${turnId}_${names.size + 1}`;
      names.set(edit.id, id);
      return { ...edit, id };
    });
}

/**
 * The ids applying `edit` decides: its own, and those of the edits to the same
 * file that waited before it on its copy. Left waiting, an earlier one came back
 * once this was applied, and applying that took this one out again.
 */
export function settledBy(messages: ChatMessage[], edit: ProposedEdit): string[] {
  const waiting = listPendingEdits(messages).filter(
    (row) => row.path === edit.path && (row.copyId ?? null) === (edit.copyId ?? null),
  );
  const at = waiting.findIndex((row) => row.id === edit.id);
  return at < 0 ? [edit.id] : waiting.slice(0, at + 1).map((row) => row.id);
}

/**
 * The messages after an undo, `was` as they were before it. An edit that waited all along was made
 * on top of the one that now waits again: they are one change, from what the first was made on.
 */
export function waitAgain(was: ChatMessage[], messages: ChatMessage[]): ChatMessage[] {
  const applied = new Set(
    was.flatMap((m) => m.edits ?? []).flatMap((e) => (e.status === "applied" ? [e.id] : [])),
  );
  const undone = new Map<string, ProposedEdit>();
  return messages.map((message) => {
    const edits = message.edits?.map((edit) => {
      if (edit.status !== "pending") return edit;
      const place = `${edit.copyId ?? ""}\n${edit.path}`;
      if (applied.has(edit.id)) {
        undone.set(place, edit);
        return edit;
      }
      const under = undone.get(place);
      const without = under && mergeThree(under.newText, edit.oldText, under.oldText);
      return without?.ok ? { ...edit, oldText: without.text } : edit;
    });
    return edits ? { ...message, edits } : message;
  });
}

/** The review pass is done, whether or not it left a note. */
export function markReviewed(
  messages: ChatMessage[],
  ids: string[],
): Array<{ id: string; edits: ProposedEdit[] }> {
  const want = new Set(ids);
  const out: Array<{ id: string; edits: ProposedEdit[] }> = [];
  for (const message of messages) {
    if (!message.edits?.some((edit) => want.has(edit.id) && !edit.reviewed)) continue;
    out.push({
      id: message.id,
      edits: message.edits.map((edit) => (want.has(edit.id) ? { ...edit, reviewed: true } : edit)),
    });
  }
  return out;
}

export function pendingPathKey(
  messages: ChatMessage[],
  activeCopyId: string | null = null,
): string {
  const paths = new Set<string>();
  for (const edit of pendingForRun(listPendingEdits(messages), undefined, activeCopyId))
    paths.add(edit.path);
  return [...paths].sort().join("|");
}

/**
 * The edits the check strip is judging and Apply writes: one per path, on the
 * copy on screen, and on the files as they are now.
 */
export function editsUnderCheck({
  messages,
  activeCopyId,
  files,
}: {
  messages: ChatMessage[];
  activeCopyId: string | null;
  files: Record<string, string>;
}): FittedEdit[] {
  return fitEdits(pendingForRun(listPendingEdits(messages), undefined, activeCopyId), files);
}

export function attachNotesToPending(
  messages: ChatMessage[],
  incoming: ProposedEdit[],
): Array<{ id: string; edits: ProposedEdit[] }> {
  // Latest first: a file with more than one waiting edit shows the last, and that is the one reviewed.
  const byMessage = new Map<string, ProposedEdit[]>();
  for (const message of [...messages].reverse()) {
    if (message.edits?.length) {
      byMessage.set(
        message.id,
        message.edits.map((e) => ({ ...e, notes: [...(e.notes ?? [])] })),
      );
    }
  }
  const touched = new Set<string>();
  for (const inc of incoming) {
    if (!inc.notes?.length) continue;
    for (const [id, edits] of byMessage) {
      const idx = edits.findIndex(
        (e) =>
          e.path === inc.path &&
          e.status === "pending" &&
          (e.copyId ?? null) === (inc.copyId ?? null),
      );
      if (idx < 0) continue;
      const current = edits[idx]!;
      edits[idx] = { ...current, notes: [...(current.notes ?? []), ...inc.notes] };
      touched.add(id);
      break;
    }
  }
  return [...touched].map((id) => ({ id, edits: byMessage.get(id)! }));
}

export function hasCodeRange(
  selection: { empty?: boolean; text: string } | null | undefined,
): boolean {
  if (!selection || selection.empty) return false;
  return selection.text.trim().length > 0;
}
