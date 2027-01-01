/** What a tab saved last may still be on its way to the others when it lets go. */
const ARRIVES_MS = 200;

/** What this tab has finished, and holds only until the others know. It may go on with it itself. */
const finished = new Map<string, Promise<unknown>>();

/**
 * Runs `work` in one of this browser's tabs at a time. While another tab is at it, this one leaves
 * it alone and resolves false. A browser without locks (a page not served over HTTPS) just runs it.
 */
export async function inOneTab(
  name: string,
  work: () => Promise<void>,
  locks: Pick<LockManager, "request"> | undefined = globalThis.navigator?.locks,
): Promise<boolean> {
  let started = false;
  const run = async () => {
    started = true;
    await work();
  };
  await finished.get(name);
  try {
    const held = locks?.request(name, { ifAvailable: true }, async (lock) => {
      if (!lock) return;
      await run();
      finished.set(name, held!);
      await new Promise((resolve) => setTimeout(resolve, ARRIVES_MS));
      finished.delete(name);
    });
    await held;
  } catch (error) {
    // The work's own failure. A page that may not take locks has not begun, and goes on without.
    if (started) throw error;
    locks = undefined;
  }
  if (!locks) await run();
  return started;
}

/** Longer than a save takes. A tab that is stuck must not keep another one from saving. */
const TURN_MS = 20_000;

/**
 * Runs `work` when no other tab of this browser is at the same thing. Unlike `inOneTab` this one waits
 * for its turn, and runs in any case: without locks, or when the other tab does not come to an end.
 */
export async function oneAfterAnother<T>(
  name: string,
  work: () => Promise<T>,
  locks: Pick<LockManager, "request"> | undefined = globalThis.navigator?.locks,
  waitMs = TURN_MS,
): Promise<T> {
  let running: Promise<T> | undefined;
  const run = () => (running ??= work());
  try {
    await locks?.request(name, { signal: AbortSignal.timeout(waitMs) }, run);
  } catch {
    // The work's own failure comes from `run` below. Else it has not begun: it goes on without a turn.
  }
  return run();
}
