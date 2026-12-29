import { toast } from "sonner";
import { NO_ANSWER } from "@/lib/ask-server";
import { flushWorkspacePersist } from "./store";

const KEY = "aperture-checks-reloaded";

/** Loads the page again for a change whose checks did not load. The change waits in the browser meanwhile. */
export async function reloadForChecks(change: string): Promise<void> {
  // Without a connection the browser would show its own error page in place of the project.
  const there = await fetch("/robots.txt", { method: "HEAD", cache: "no-store" }).then(
    (answer) => answer.status < 500,
    () => false,
  );
  if (!there) {
    toast.error(NO_ANSWER);
    return;
  }
  try {
    window.sessionStorage.setItem(KEY, change);
  } catch {
    // Storage blocked: the page then asks again, and nothing else is lost.
  }
  flushWorkspacePersist();
  window.location.reload();
}

/**
 * True when that was done for this change already. What does not load then either cannot run here (a filter
 * holds it back, say), so it reads as a dash like any other check that cannot, and Apply no longer waits.
 */
export function reloadedForChecks(change: string): boolean {
  try {
    return window.sessionStorage.getItem(KEY) === change;
  } catch {
    return false;
  }
}
