import { toast } from "sonner";
import { listPendingEdits } from "./edits";
import { useWorkspace } from "./store";

/** Clears the chat from its button, and says why a part of it is still there. */
export function clearChat(): void {
  useWorkspace.getState().clearChat();
  const { messages, agentRunning } = useWorkspace.getState();
  const staged = [...new Set(listPendingEdits(messages).map((edit) => edit.path))];
  if (agentRunning || messages.some((m) => m.atWork))
    toast.info("Not cleared yet: Composer is still working on this.");
  else if (staged.length === 1)
    toast.info(`Not cleared yet: ${staged[0]} has a staged change. Apply or reject it first.`);
  else if (staged.length > 1)
    toast.info(
      `Not cleared yet: ${staged.length} files have a staged change. Apply or reject them first.`,
    );
}
