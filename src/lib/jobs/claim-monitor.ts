/** Monitor the exact database claim, not merely a local worker's controller.
 * A failure to verify the claim is fail-closed. No overlapping polls or late
 * completions can re-arm the timer after the worker exits.
 */
export function monitorClaim(
  controller: AbortController,
  isCurrent: () => Promise<boolean>,
  pollMs = 2000,
) {
  let released = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<boolean> | undefined;
  function release() {
    released = true;
    clearTimeout(timer);
    controller.signal.removeEventListener("abort", release);
  }
  function check(): Promise<boolean> {
    if (released || controller.signal.aborted) return Promise.resolve(false);
    if (inFlight) return inFlight;
    inFlight = (async () => {
      let current = false;
      try {
        current = await isCurrent();
      } catch {
        // Storage unavailable means we cannot establish ownership safely.
      }
      if (released || controller.signal.aborted) return false;
      if (!current) controller.abort();
      return current;
    })().finally(() => {
      inFlight = undefined;
    });
    return inFlight;
  }
  async function poll() {
    if (await check()) {
      if (!released && !controller.signal.aborted) timer = setTimeout(poll, pollMs);
    }
  }
  controller.signal.addEventListener("abort", release, { once: true });
  if (!controller.signal.aborted) timer = setTimeout(poll, pollMs);
  else release();
  return { check, release };
}
