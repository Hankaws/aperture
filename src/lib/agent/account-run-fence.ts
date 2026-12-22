import { monitorClaim } from "../jobs/claim-monitor.ts";

/** Follow deletion across server instances without regarding a cached session
 * or a completed remote request as proof that the account is still active.
 */
export async function runWithOwnerFence<T>(
  parent: AbortSignal | undefined,
  ownerIsLive: () => Promise<boolean>,
  work: (signal: AbortSignal, revoked: AbortSignal) => Promise<T>,
  pollMs = 2000,
): Promise<T> {
  const controller = new AbortController();
  const monitor = monitorClaim(controller, ownerIsLive, pollMs);
  const signal = parent ? AbortSignal.any([parent, controller.signal]) : controller.signal;
  const stopped = () => new Error("The account is no longer available or the run was stopped.");
  try {
    if (signal.aborted || !(await monitor.check()) || signal.aborted) throw stopped();
    const result = await work(signal, controller.signal);
    // The parent may be an ordinary inline deadline: preserve the loop
    // result (including partial work) unless account ownership was lost.
    if (controller.signal.aborted || !(await monitor.check())) throw stopped();
    return result;
  } finally {
    monitor.release();
  }
}
