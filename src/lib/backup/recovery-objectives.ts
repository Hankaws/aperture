/**
 * Phase 8.2: the numbers of the recovery exercise, kept apart from the drill itself so that they
 * can be checked without a database. docs/phase-8-recovery-rpo-rto.md explains them.
 *
 * RPO (recovery point objective): how much work may be lost, counted back from the loss.
 * RTO (recovery time objective): how long getting it back may take.
 * Neither is approved yet. The targets below are proposals for the owner to accept or change.
 */

/** A copy every night, at 03:23 UTC (docs/backup.yml). */
export const NIGHTLY_CADENCE_MS = 24 * 60 * 60 * 1000;

/**
 * GitHub can start a scheduled run hours late (docs/backup.md). How many hours is not promised
 * anywhere, so this allowance is an assumption of the proposal, not a measurement.
 */
export const ASSUMED_SCHEDULE_DELAY_MS = 6 * 60 * 60 * 1000;

/** "Site watch" opens an issue when the last copy is more than three days old (docs/backup.md). */
export const SITE_WATCH_STALE_MS = 3 * 24 * 60 * 60 * 1000;

export type Targets = {
  /** The oldest recovery point that is still acceptable. */
  rpoMs: number;
  /** The longest recovery that is still acceptable. */
  rtoMs: number;
};

/** Proposed, not approved: one nightly interval plus the assumed delay, and four hours to recover. */
export const PROPOSED_TARGETS: Targets = {
  rpoMs: NIGHTLY_CADENCE_MS + ASSUMED_SCHEDULE_DELAY_MS,
  rtoMs: 4 * 60 * 60 * 1000,
};

export type StepTimings = {
  /** Making, packing and locking the copy. Happens before any loss, so it is not part of the RTO. */
  backupMs: number;
  /** Opening the locked copy, unpacking it, and checking it is whole and matches its receipt. */
  decryptVerifyMs: number;
  /** Putting it into the empty database. */
  restoreMs: number;
  /** Replaying deletions from the independent journal. */
  deletionReplayMs: number;
  /** Comparing the result with what was there before the copy, before and after the deletion replay. */
  postRestoreVerifyMs: number;
};

const finiteNonNegative = (value: number, name: string) => {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} is not a duration: ${value}`);
  return value;
};

/**
 * The measured RTO of the drill: from taking the copy in hand to a restored database that has
 * been checked. It leaves out what only a person and the host do: choosing the copy, publishing
 * the closed site, the five minutes of waiting, and publishing the open site again.
 */
export function measuredRtoMs(timings: StepTimings): number {
  return (
    finiteNonNegative(timings.decryptVerifyMs, "decryptVerifyMs") +
    finiteNonNegative(timings.restoreMs, "restoreMs") +
    finiteNonNegative(timings.deletionReplayMs, "deletionReplayMs") +
    finiteNonNegative(timings.postRestoreVerifyMs, "postRestoreVerifyMs")
  );
}

/**
 * The worst recovery point when the database is lost just before the next copy: one interval,
 * plus however late that next copy may start, plus the age of the newest copy that can be used
 * when the newest one is of an empty database (docs/backup.md says to take an older one then).
 */
export function worstCaseRpoMs({
  cadenceMs = NIGHTLY_CADENCE_MS,
  scheduleDelayMs = ASSUMED_SCHEDULE_DELAY_MS,
  missedCopies = 0,
}: { cadenceMs?: number; scheduleDelayMs?: number; missedCopies?: number } = {}): number {
  if (!Number.isInteger(missedCopies) || missedCopies < 0)
    throw new Error(`missedCopies is not a count: ${missedCopies}`);
  return (
    finiteNonNegative(cadenceMs, "cadenceMs") * (1 + missedCopies) +
    finiteNonNegative(scheduleDelayMs, "scheduleDelayMs")
  );
}

/** How old the copy was when the database was lost. */
export function recoveryPointAgeMs(copyMade: string | Date, lostAt: string | Date): number {
  const made = new Date(copyMade).getTime();
  const lost = new Date(lostAt).getTime();
  if (!Number.isFinite(made) || !Number.isFinite(lost))
    throw new Error("The copy time or the loss time is not a time.");
  if (lost < made) throw new Error("The loss is before the copy was made.");
  return lost - made;
}

export type Verdict = "pass" | "fail";

export type ObjectiveResult = {
  measuredMs: number;
  targetMs: number;
  verdict: Verdict;
};

export const judge = (measuredMs: number, targetMs: number): ObjectiveResult => ({
  measuredMs: finiteNonNegative(measuredMs, "measured"),
  targetMs: finiteNonNegative(targetMs, "target"),
  verdict: measuredMs <= targetMs ? "pass" : "fail",
});

/** Milliseconds as a short text: 812 ms, 4.2 s, 3.5 min, 30 h. */
export function formatDuration(ms: number): string {
  finiteNonNegative(ms, "duration");
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  if (ms < 3_600_000) return `${(ms / 60_000).toFixed(1)} min`;
  const hours = ms / 3_600_000;
  return `${Number.isInteger(hours) ? hours : hours.toFixed(1)} h`;
}
