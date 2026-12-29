/**
 * The /check funnel, counted on the server in `checkPublicPull` (src/lib/github/public-pull.ts):
 * how many pull request links were submitted, how many checks came back (by verdict), how many
 * failed (by reason), and how long checks took and how many files they changed, in buckets.
 * Each is an increment in the existing `event_counts` table: a number per UTC day and nothing
 * else. No pull request link, repository name, address, account, cookie or code is read or kept.
 * Counting never changes what /check answers: a count that cannot be kept is dropped.
 */
import { dayOf, type CheckFunnelEvent } from "./event-counts.ts";

/** What `checkPublicPull` answers, as far as counting needs to know. */
export type CountedResult =
  | { ok: true; verdict: "red" | "look" | "clear"; pull: { changedFiles: number } }
  | { ok: false; error: string; limited?: true; connect?: true };

export type Failure = "missing" | "large" | "limited" | "timeout" | "error";

/** The runtime bucket of a check that took `ms` milliseconds. */
export function runtimeBucket(ms: number): CheckFunnelEvent {
  if (ms < 5_000) return "check_ms_lt5s";
  if (ms < 15_000) return "check_ms_5_15s";
  if (ms < 60_000) return "check_ms_15_60s";
  return "check_ms_gte60s";
}

/** The changed-file bucket of a result, or null when it changed no files. */
export function filesBucket(changedFiles: number): CheckFunnelEvent | null {
  if (changedFiles <= 0) return null;
  if (changedFiles <= 5) return "check_files_1_5";
  if (changedFiles <= 20) return "check_files_6_20";
  return "check_files_gt20";
}

/**
 * Why a check failed, from the branch that answered (`readAndCheck`, `limitedResult`, the
 * caller's rate limit, or the catch-all). `limited` is set when GitHub's hourly limit stopped
 * the read; `limitedResult` words it, always starting the same way.
 */
export function failureOf(result: { error: string; limited?: true }): Failure {
  if (result.limited || result.error.startsWith("GitHub is not serving this pull request's diff"))
    return "limited";
  if (result.error.startsWith("GitHub shows no public pull request #")) return "missing";
  if (result.error.startsWith("This pull request's diff is too big to read here.")) return "large";
  if (result.error.startsWith("This pull request takes too long to check here.")) return "timeout";
  return "error";
}

/** The events for how a submitted check ended, with how long it took. */
export function outcomeEvents(result: CountedResult, ms: number, failure?: Failure) {
  const events: CheckFunnelEvent[] = [runtimeBucket(ms)];
  if (result.ok) {
    events.push(`check_completed_${result.verdict}`);
    const files = filesBucket(result.pull.changedFiles);
    if (files) events.push(files);
  } else {
    events.push(`check_failed_${failure ?? failureOf(result)}`);
  }
  return events;
}

type Writer = (events: readonly CheckFunnelEvent[]) => Promise<void>;

/** Adds one to today's count of each event, with the same upsert as `countEvent`. */
const writeCounts: Writer = async (events) => {
  const { getSql } = await import("./db.ts");
  const sql = await getSql();
  const day = dayOf(Date.now());
  for (const event of events) {
    await sql`
      insert into event_counts (day, event, n) values (${day}, ${event}, 1)
      on conflict (day, event) do update set n = event_counts.n + 1`;
  }
};

/** Count `events`. Never throws and never rejects: a count that fails is logged and dropped. */
export async function countCheck(events: readonly CheckFunnelEvent[], write: Writer = writeCounts) {
  try {
    if (events.length > 0) await write(events);
  } catch (error) {
    console.warn("[counts] check funnel not counted", error);
  }
}
