import { toast } from "sonner";
import { besideWaiting, type ApartEdit } from "./edits";
import { useWorkspace } from "./store";
import type { ChatMessage } from "./types";

/** What the agent changes is not finished while it works, so nothing can go beside it yet. */
export const WAIT_FOR_TURN = "Wait until the Composer turn finishes.";

/** A reply that was made apart from the chat. Its run and copy follow from where it goes. */
type ApartReply = Omit<ChatMessage, "role" | "runId" | "copyId" | "edits"> & { edits: ApartEdit[] };

/**
 * Adds a finished job or a patch to the chat as a run of its own, and says so. Its change joins the one that waits, or
 * gets a copy named `label` where the two do not fit together: Apply never drops one unseen. False when it cannot be
 * added now, with the reason said.
 */
export function bringIn({ edits, ...reply }: ApartReply, label: string, said: string): boolean {
  const ws = useWorkspace.getState();
  if (ws.agentRunning) {
    toast.error(WAIT_FOR_TURN);
    return false;
  }
  const placed = besideWaiting(edits, ws);
  const ownCopy = placed.copyId === undefined;
  const copyId = ownCopy ? ws.forkCopy(label) : placed.copyId;
  const on = copyId && placed.edits.length > 0 ? { copyId } : {};
  ws.addMessage({
    ...reply,
    role: "assistant",
    runId: reply.id,
    edits: placed.edits.map((edit) => ({ ...edit, ...on })),
    ...on,
  });
  toast.success(said, {
    description: ownCopy
      ? "On its own copy, next to what already waits: keep the one you want."
      : undefined,
  });
  return true;
}
