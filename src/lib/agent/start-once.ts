import { inOneTab } from "../workspace/one-tab.ts";
import { flushWorkspacePersist, knowOtherTab, useWorkspace } from "../workspace/store.ts";

const newest = () => useWorkspace.getState().messages.at(-1)?.id;

/**
 * Starts a run that another tab with the same project may be starting too: a button pressed in both, or
 * the fix of a red change, which nobody presses. The first one counts, because a run can cost money. A tab
 * where the chat has moved on in the meantime leaves it alone.
 */
export function startOnce(run: () => Promise<void> | void): Promise<boolean> {
  const seen = newest();
  return inOneTab(`aperture-run-after-${seen}`, async () => {
    // Takes in what another tab saved, so that a run started there is known here.
    knowOtherTab();
    if (newest() !== seen) return;
    const running = run();
    // The others know of it from its first moment.
    flushWorkspacePersist();
    await running;
  });
}
