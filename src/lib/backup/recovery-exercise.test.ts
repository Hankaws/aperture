import assert from "node:assert/strict";
import test from "node:test";
import { runRecoveryExercise } from "./recovery-exercise.ts";
import {
  formatDuration,
  judge,
  measuredRtoMs,
  NIGHTLY_CADENCE_MS,
  PROPOSED_TARGETS,
  recoveryPointAgeMs,
  worstCaseRpoMs,
} from "./recovery-objectives.ts";

test("the measured RTO is the recovery itself, without making the copy", () => {
  assert.equal(
    measuredRtoMs({
      backupMs: 1000,
      decryptVerifyMs: 1,
      restoreMs: 2,
      deletionReplayMs: 4,
      postRestoreVerifyMs: 8,
    }),
    15,
  );
  assert.throws(() =>
    measuredRtoMs({
      backupMs: 0,
      decryptVerifyMs: -1,
      restoreMs: 0,
      deletionReplayMs: 0,
      postRestoreVerifyMs: 0,
    }),
  );
});

test("the worst recovery point follows the nightly cadence, its delay and missed copies", () => {
  const hour = 60 * 60 * 1000;
  assert.equal(NIGHTLY_CADENCE_MS, 24 * hour);
  assert.equal(worstCaseRpoMs(), 30 * hour);
  assert.equal(worstCaseRpoMs({ scheduleDelayMs: 0 }), 24 * hour);
  assert.equal(worstCaseRpoMs({ missedCopies: 1 }), 54 * hour);
  assert.throws(() => worstCaseRpoMs({ missedCopies: 0.5 }));
  assert.equal(PROPOSED_TARGETS.rpoMs, 30 * hour);
  assert.equal(PROPOSED_TARGETS.rtoMs, 4 * hour);
});

test("the age of the recovery point, and pass or fail against a target", () => {
  assert.equal(
    recoveryPointAgeMs("2026-12-25T03:23:00Z", "2026-12-25T05:23:00Z"),
    2 * 60 * 60 * 1000,
  );
  assert.throws(() => recoveryPointAgeMs("2026-12-25T05:23:00Z", "2026-12-25T03:23:00Z"));
  assert.throws(() => recoveryPointAgeMs("not a time", "2026-12-25T03:23:00Z"));
  assert.equal(judge(10, 10).verdict, "pass");
  assert.equal(judge(11, 10).verdict, "fail");
  assert.equal(formatDuration(812), "812 ms");
  assert.equal(formatDuration(4200), "4.2 s");
  assert.equal(formatDuration(30 * 3_600_000), "30 h");
});

test("the recovery exercise restores a nightly copy on disposable databases and meets the proposed targets", async () => {
  const report = await runRecoveryExercise();
  assert.deepEqual(
    Object.entries(report.checks).filter(([, ok]) => !ok),
    [],
  );
  assert.equal(report.checks.restoreRefusedUnlessClosedForRestore, true);
  assert.equal(report.checks.deletionFencesIntact, true);
  assert.deepEqual(
    report.gate.answers.filter((a) => a.closed !== "restore").map((a) => a.status),
    [404, 404, 404, 404],
  );
  assert.equal(report.seeded.accounts, 4);
  assert.ok(report.recoveryPoint.drillAgeMs >= 0);
  assert.equal(report.targets.approved, false);
  assert.equal(report.rpo.verdict, "pass");
  assert.equal(report.rto.verdict, "pass");
  assert.ok(report.timings.measuredRtoMs > 0);
  assert.equal(report.passed, true);

  // A target below what was measured fails, so the thresholds are real.
  const strict = await runRecoveryExercise({ targets: { rpoMs: 1000, rtoMs: 0 } });
  assert.equal(strict.rpo.verdict, "fail");
  assert.equal(strict.rto.verdict, "fail");
  assert.equal(strict.passed, false);
});
