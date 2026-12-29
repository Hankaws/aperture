/**
 * The few things the site counts, by the day, to see whether the example result helps people on
 * to a check of their own: how often it is opened, how often a real check follows in the same tab,
 * and how often that leads on to adding the check to the repository; and how often a result is
 * passed on to someone else, and opened by them. A count and nothing else
 * (migrations/0024_event_counts.sql); the privacy page says so.
 */
export const EVENTS = {
  "example-home": "The home page's glance at a result was opened.",
  "example-check": '"What a result looks like" was opened on /check.',
  "check-after-example":
    "A real pull request was checked in a tab where an example was opened first.",
  "add-after-example":
    '"Check every new change" (or "Send this to the person who can") was pressed on a real result, in a tab where an example was opened first.',
  "result-shared":
    "A checked pull request's result was passed on: its picture shared, saved or copied, its link copied, or Post it on X pressed.",
  "shared-opened":
    "/check was opened from a result's link someone passed on (copied, posted, or in a pull request comment).",
} as const;

export type CountEvent = keyof typeof EVENTS;

/**
 * The /check funnel, counted on the server (\`check-funnel.ts\`): submitted, completed by verdict,
 * failed by reason, and runtime and changed-file buckets. Only the server writes these; the
 * browser's \`countEvent\` does not accept them.
 */
export const CHECK_FUNNEL_EVENTS = {
  check_submitted: "A pull request link that could be read was submitted on /check.",
  check_completed_red: "A /check came back with a red verdict.",
  check_completed_look: "A /check came back with a verdict to look closer.",
  check_completed_clear: "A /check came back with a clear verdict.",
  check_failed_bad_link: "A /check was asked for something that is not a pull request link.",
  check_failed_missing: "A /check found no public pull request at the link.",
  check_failed_large: "A /check's pull request diff was too big to read.",
  check_failed_limited: "GitHub's hourly limit stopped a /check from reading the pull request.",
  check_failed_timeout: "A /check's pull request took too long to check.",
  check_failed_error:
    "A /check failed for another reason, such as a rate limit or GitHub not answering.",
  check_ms_lt5s: "A /check ended in under 5 seconds.",
  check_ms_5_15s: "A /check ended in 5 to 15 seconds.",
  check_ms_15_60s: "A /check ended in 15 to 60 seconds.",
  check_ms_gte60s: "A /check ended in 60 seconds or more.",
  check_files_1_5: "A /check result's pull request changed 1 to 5 files.",
  check_files_6_20: "A /check result's pull request changed 6 to 20 files.",
  check_files_gt20: "A /check result's pull request changed more than 20 files.",
} as const;

export type CheckFunnelEvent = keyof typeof CHECK_FUNNEL_EVENTS;

/** Every event the table may hold: the browser's and the /check funnel's. */
export const COUNTED_EVENTS = { ...EVENTS, ...CHECK_FUNNEL_EVENTS } as const;

export type CountedEvent = keyof typeof COUNTED_EVENTS;

export const isCountEvent = (value: unknown): value is CountEvent =>
  typeof value === "string" && Object.hasOwn(EVENTS, value);

export const isCountedEvent = (value: unknown): value is CountedEvent =>
  typeof value === "string" && Object.hasOwn(COUNTED_EVENTS, value);

/** The UTC day of `at`, as the table keeps it: 2026-12-18. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** How many days /api/counts shows. */
export const COUNT_DAYS = 30;

/** How long a day's counts are kept: a year, then deleted (countEvent prunes them). */
export const KEEP_DAYS = 365;

/** Counts for days before this one (UTC) are older than KEEP_DAYS and get deleted. */
export const pruneBefore = (now: number): string => dayOf(now - KEEP_DAYS * 86_400_000);

export type CountRow = { day: string; event: string; n: number };

export type CountSummary = {
  since: string;
  days: number;
  events: Record<CountedEvent, { total: number; byDay: Record<string, number> }>;
  /** Real checks after an example, per example opened: how often an example leads on. Null before any is opened. */
  followThrough: number | null;
  /** Presses of "Check every new change" after an example, per example opened. Null before any is opened. */
  addThrough: number | null;
  /**
   * /check submissions that neither came back with a result nor failed with a reason: abandoned,
   * or cut off before the server answered. Bad links were never submitted, so they are not in it.
   */
  checkDropOff: number;
};

/** The rows of the last `days` days up to `now`, by event, with totals. Unknown events are left out. */
export function summarize(rows: readonly CountRow[], now: number, days = COUNT_DAYS): CountSummary {
  const since = dayOf(now - (days - 1) * 86_400_000);
  const events = Object.fromEntries(
    Object.keys(COUNTED_EVENTS).map((event) => [
      event,
      { total: 0, byDay: {} as Record<string, number> },
    ]),
  ) as CountSummary["events"];
  for (const row of rows) {
    if (!isCountedEvent(row.event) || row.day < since) continue;
    const entry = events[row.event];
    entry.byDay[row.day] = (entry.byDay[row.day] ?? 0) + row.n;
    entry.total += row.n;
  }
  const opened = events["example-home"].total + events["example-check"].total;
  const per = (n: number) => (opened === 0 ? null : Math.round((n / opened) * 1000) / 1000);
  return {
    since,
    days,
    events,
    followThrough: per(events["check-after-example"].total),
    addThrough: per(events["add-after-example"].total),
    checkDropOff:
      events.check_submitted.total -
      events.check_completed_red.total -
      events.check_completed_look.total -
      events.check_completed_clear.total -
      events.check_failed_missing.total -
      events.check_failed_large.total -
      events.check_failed_limited.total -
      events.check_failed_timeout.total -
      events.check_failed_error.total,
  };
}
