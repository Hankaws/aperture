import type { BenchSummary } from "./run.ts";

/**
 * Misses among the mistakes no check can see (behaviour no test covers).
 * The rest of the misses, if any, sit in "stopped of catchable".
 */
export function unseenMisses(summary: BenchSummary): number {
  const missed = summary.bad - summary.caught;
  return missed - (summary.catchable - summary.caughtCatchable);
}

/**
 * Homepage hero line for the editor benchmark. Numbers come from
 * `results.json` (or a live `BenchSummary`), never from hard-coded counts.
 */
export function homepageBenchmarkCopy(summary: BenchSummary): string {
  const total = summary.bad + summary.good;
  const unseen = unseenMisses(summary);
  let text = `In a listed set of ${total} staged edits, it stopped ${summary.caughtCatchable} of ${summary.catchable} mistakes a check can see.`;
  const extras: string[] = [];
  if (unseen > 0) extras.push(`${unseen} changes no test covers got through`);
  if (summary.falseAlarms > 0) {
    extras.push(
      `${summary.falseAlarms} of ${summary.good} correct edits ${summary.falseAlarms === 1 ? "was" : "were"} flagged`,
    );
  }
  if (extras.length === 1) text += ` ${extras[0]}.`;
  else if (extras.length === 2) text += ` ${extras[0]}, and ${extras[1]}.`;
  return text;
}
