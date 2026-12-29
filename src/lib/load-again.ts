/** Pauses before a file of the page that did not come is asked for again. */
const PAUSES_MS = [1_000, 3_000];

/**
 * Loads a part of the page that is only needed now, and asks again when it does not come: a dropped
 * connection is often back by then. Null when it stays away. A tab that was open while a new version
 * went live never gets it, since the files of the old one are gone.
 */
export async function loadAgain<T>(
  load: () => Promise<T | null>,
  signal?: AbortSignal,
  pauses: readonly number[] = PAUSES_MS,
): Promise<T | null> {
  for (const pause of [0, ...pauses]) {
    if (pause) await new Promise((resolve) => setTimeout(resolve, pause));
    signal?.throwIfAborted();
    const loaded = await load().catch(() => null);
    if (loaded) return loaded;
  }
  return null;
}
