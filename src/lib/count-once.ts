import type { CountEvent } from "./event-counts";

const SEEN = "aperture:counted:";
const EXAMPLE = "aperture:saw-example";

/** Whether the browser asks not to be tracked (Do Not Track, Global Privacy Control): then nothing is sent. */
function declined(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  return nav.doNotTrack === "1" || nav.globalPrivacyControl === true;
}

/**
 * Count `event` once in this tab (event-counts.ts): opening the example twice is one opening. Sent
 * in the background; nothing waits on it, and nothing is sent when the browser declines tracking.
 */
export function countOnce(event: CountEvent): void {
  try {
    if (event === "example-home" || event === "example-check") sessionStorage.setItem(EXAMPLE, "1");
    if (declined() || sessionStorage.getItem(SEEN + event)) return;
    sessionStorage.setItem(SEEN + event, "1");
  } catch {
    return; // No storage (a locked-down browser): not counted rather than counted twice.
  }
  void import("./event-counts.api").then(({ countEvent }) =>
    countEvent({ data: { event } }).catch(() => {}),
  );
}

/**
 * Something done on a real result (`check-after-example`: the check came back;
 * `add-after-example`: "Check every new change" pressed), counted when an example was opened in
 * this tab first.
 */
export function countAfterExample(event: "check-after-example" | "add-after-example"): void {
  try {
    if (sessionStorage.getItem(EXAMPLE)) countOnce(event);
  } catch {
    // No storage: nothing to go on.
  }
}
