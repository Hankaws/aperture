/**
 * Regular expressions that a project brings with it: a check in `.aperture/checks.json`, a Jest
 * `testRegex`. How long one takes depends on how it is written, so all of them together get a
 * stretch of time and are stopped at its end.
 *
 * Where nothing can stop a pattern halfway (a browser), the time is looked at between two texts.
 */
import { timeLeft, within, type Stretch } from "./time-limit.ts";

/** For each text whether `pattern` matches it, or null when that took longer than there was time. */
export function matchEach(
  pattern: RegExp,
  texts: readonly string[],
  time: Stretch,
): boolean[] | null {
  if (texts.length === 0) return [];
  const match = () => {
    const out: boolean[] = [];
    for (const text of texts) {
      if (timeLeft(time) <= 0) return null;
      out.push(pattern.test(text));
    }
    return out;
  };
  try {
    return within(time, match)?.value ?? null;
  } catch {
    // A pattern the engine gives up on.
    return null;
  }
}
