/**
 * Phase 8.2 recovery exercise on disposable databases in memory. docs/phase-8-recovery-rpo-rto.md.
 *
 *   node --experimental-strip-types scripts/recovery-exercise.ts [--json]
 *
 * It takes no database address and reads no database setting: every database is made in this
 * process and gone when it ends. Exit 0 when every check and both proposed objectives pass.
 */
import { runRecoveryExercise } from "../src/lib/backup/recovery-exercise.ts";
import { formatDuration } from "../src/lib/backup/recovery-objectives.ts";

const args = process.argv.slice(2);
if (args.some((arg) => arg !== "--json")) {
  console.error("Usage: node --experimental-strip-types scripts/recovery-exercise.ts [--json]");
  process.exit(2);
}

try {
  const report = await runRecoveryExercise();
  if (args.includes("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    const t = report.timings;
    console.log(
      "Recovery exercise on disposable databases in memory. Not a production measurement.",
    );
    console.log(
      `Seeded copy: ${report.seeded.accounts} accounts, ${report.seeded.projects} projects, ${report.seeded.copiedRows} rows, ${report.seeded.copyBytes} bytes locked.`,
    );
    for (const [name, ok] of Object.entries(report.checks))
      console.log(`  ${ok ? "ok  " : "FAIL"} ${name}`);
    console.log(
      `Gate: ${report.gate.answers.map((a) => `${a.closed} ${a.method} ${a.status}`).join(", ")}`,
    );
    console.log(
      `Backup ${formatDuration(t.backupMs)}; open and check ${formatDuration(t.decryptVerifyMs)}; restore ${formatDuration(t.restoreMs)}; deletion replay ${formatDuration(t.deletionReplayMs)}; check afterwards ${formatDuration(t.postRestoreVerifyMs)}.`,
    );
    console.log(
      `Measured RTO ${formatDuration(t.measuredRtoMs)} against proposed ${formatDuration(report.rto.targetMs)}: ${report.rto.verdict}.`,
    );
    console.log(
      `Copy was ${formatDuration(report.recoveryPoint.drillAgeMs)} old when the drill lost the database. Worst case from the nightly cadence: ${formatDuration(report.recoveryPoint.worstCaseRpoMs)}, against proposed RPO ${formatDuration(report.rpo.targetMs)}: ${report.rpo.verdict}. With one missed copy: ${formatDuration(report.recoveryPoint.worstCaseWithOneMissedCopyMs)}.`,
    );
    console.log("The targets are proposals and are not approved by the owner.");
    console.log(report.passed ? "Passed." : "Failed.");
  }
  process.exitCode = report.passed ? 0 : 1;
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
