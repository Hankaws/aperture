/** For tests only. */
import assert from "node:assert/strict";

/**
 * What `run` gives, which must not take long: a text made to be slow is read like any other. Such
 * tests take a text for which the wrong way would need minutes and the right one some milliseconds,
 * so a slow machine changes nothing. Nor does a busy one: what counts is the processor's time, not
 * the wait for it. Give each text its own call, or many quick ones add up to a slow one.
 */
export function quickly<T>(run: () => T, ms = 3_000): T {
  const started = process.cpuUsage();
  const result = run();
  const { user, system } = process.cpuUsage(started);
  const took = (user + system) / 1000;
  assert.ok(took < ms, `took ${Math.round(took)} ms`);
  return result;
}
