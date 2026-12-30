import { toast } from "sonner";
import { besideWaiting, listPendingEdits, takesBack, withoutTaken, type ApartEdit } from "./edits";
import { fitEdits } from "./fit";
import { useWorkspace } from "./store";
import type { ChatMessage, ProposedEdit } from "./types";

/** What the agent changes is not finished while it works, so nothing can go beside it yet. */
export const WAIT_FOR_TURN = "Wait until the Composer turn finishes.";
/** Said of a change that could not join the one that waits. */
export const ON_ITS_OWN_COPY = "On its own copy, next to what already waits.";

/** What the messages and the edits of a change say about where it waits. */
type On = { copyId?: string };

/**
 * Finds a place for a change made apart from the chat. It joins the one that waits, or gets a copy named `label` where
 * the two do not fit together. One answer of several to a `task` always gets one, or the next would join it. `ownCopy`:
 * it is on a copy apart from what already waits.
 */
export function place(
  edits: ApartEdit[],
  label: string,
  task?: string,
): { edits: ProposedEdit[]; on: On; ownCopy: boolean } {
  const ws = useWorkspace.getState();
  const found: ReturnType<typeof besideWaiting> = task ? { edits } : besideWaiting(edits, ws);
  // What it took back of the change it was given waits no more, and is no change of its own.
  const taken = new Set<ProposedEdit>();
  const ids = edits.flatMap(({ given }, i) => {
    const edit = found.edits[i]!;
    if (!given || !fitEdits([edit], ws.files).every((now) => takesBack(now, ws.files))) return [];
    taken.add(edit);
    return given.id;
  });
  for (const patch of withoutTaken(ws.messages, ids))
    ws.patchMessage(patch.id, { edits: patch.edits });
  const placed = { ...found, edits: found.edits.filter((edit) => !taken.has(edit)) };
  const apart = placed.edits.length > 0 && placed.copyId === undefined;
  const ownCopy = apart && listPendingEdits(useWorkspace.getState().messages).length > 0;
  const copyId = apart ? ws.forkCopy(label, task) : placed.copyId;
  const on = copyId && placed.edits.length > 0 ? { copyId } : {};
  return { edits: placed.edits.map((edit) => ({ ...edit, ...on })), on, ownCopy };
}

/** A reply that was made apart from the chat. Its run and copy follow from where it goes. */
type ApartReply = Omit<ChatMessage, "role" | "title" | "runId" | "copyId" | "edits"> & {
  edits: ApartEdit[];
};

/**
 * Adds a finished job or a patch to the chat as a run of its own, called `label`, and says so. False when it cannot be
 * added now, with the reason said.
 */
export function bringIn({ edits, ...reply }: ApartReply, label: string, said: string): boolean {
  const ws = useWorkspace.getState();
  if (ws.agentRunning) {
    toast.error(WAIT_FOR_TURN);
    return false;
  }
  const placed = place(edits, label);
  ws.addMessage({
    ...reply,
    role: "assistant",
    title: label,
    runId: reply.id,
    edits: placed.edits,
    ...placed.on,
  });
  // As after a run of Composer. A file the change makes is not there to open yet.
  const first = placed.edits.find((edit) => ws.files[edit.path] !== undefined);
  if (first) ws.openFile(first.path);
  toast.success(said, { description: placed.ownCopy ? ON_ITS_OWN_COPY : undefined });
  return true;
}
