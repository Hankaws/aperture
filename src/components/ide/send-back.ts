import { toast } from "sonner";
import { workedOnElsewhere } from "@/lib/agent/at-work";
import { submitAgent } from "@/lib/agent/run";
import { startOnce } from "@/lib/agent/start-once";
import type { ModelSource } from "@/lib/billing/plans";
import { useIdeUi } from "@/lib/ui-store";
import { takeAttempt } from "@/lib/workspace/attempt";
import { editsUnderCheck } from "@/lib/workspace/edits";
import { useWorkspace } from "@/lib/workspace/store";
import type { ProposedEdit } from "@/lib/workspace/types";

/** Another tab already works on this change. A second run would be paid for twice, so it says so instead. */
export function takenElsewhere(edits: ProposedEdit[]): boolean {
  const taken = workedOnElsewhere(useWorkspace.getState().messages, edits);
  if (taken) toast.info("Not sent: Composer is already working on this in another tab.");
  return taken;
}

/**
 * Send back: the held change goes back to Composer with the failing check's
 * evidence. One action, shared by the verdict above the diff and Composer's
 * own bar (which the phone shows), so both do exactly the same thing.
 */
export function sendBack(source: ModelSource | null | undefined) {
  void startOnce(() => fixChecks(source));
}

function fixChecks(source: ModelSource | null | undefined) {
  const pendingEdits = editsUnderCheck(useWorkspace.getState());
  // Applied or dropped in another tab a moment ago: nothing is left to fix.
  if (pendingEdits.length === 0 || takenElsewhere(pendingEdits)) return;
  const hint = useIdeUi.getState().checkHint;
  const detail = hint?.detail ?? "A check failed.";
  const path = hint?.path;
  const snap = takeAttempt();
  if (snap && !useIdeUi.getState().failedAttempt) useIdeUi.getState().setFailedAttempt(snap);
  if (path) useWorkspace.getState().openFile(path);
  useIdeUi.getState().setMobilePane("editor");
  return submitAgent("Fix the failing checks", "composer", source, {
    phase: "skip",
    apiInstruction:
      hint?.prompt ??
      `${detail}\nFix only this with propose_edit. Pass confidence from 0 to 1. Below 0.8 the edit is dropped and the turn stops.`,
    pendingEdits,
  });
}
