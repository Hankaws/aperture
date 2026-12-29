/** For tests only. */
import assert from "node:assert/strict";

/**
 * What `run` gives, which must not take long: a text made to be slow is read like any other. Such
 * tests take a text for which the wrong way would need minutes and the right one some milliseconds,
 * so a slow or busy machine changes nothing.
 */
export function quickly<T>(run: () => T, ms = 3_000): T {
  const started = performance.now();
  const before = process.cpuUsage();
  const result = run();
  const { user, system } = process.cpuUsage(before);
  // What this process worked, when the clock says more: a busy machine makes it wait its turn, and
  // that says nothing about the code. Slow code is slow by both.
  const took = Math.min(performance.now() - started, (user + system) / 1000);
  assert.ok(took < ms, `took ${Math.round(took)} ms`);
  return result;
}
