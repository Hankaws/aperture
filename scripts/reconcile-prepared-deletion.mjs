/** Default is read-only plan for one existing, fenced deletion claim. Apply
 * only with explicit operator confirmation, never automatic/batch. */
import {
  applyConfiguration,
  connection,
  readConfiguration,
} from "./deletion-recovery-connections.mjs";
import {
  completePreparedDeletion,
  planPreparedDeletion,
  sampleDeletionRecovery,
} from "../src/lib/account/deletion-recovery.ts";
import { journalHead, remoteDeletionJournal } from "../src/lib/account/deletion-journal.ts";

async function main() {
  const read = readConfiguration(process.env);
  const intent = applyConfiguration(process.env, read, process.argv.slice(2));
  const primary = await connection(read.primary, true);
  let journal;
  let primaryWriter;
  let journalWriter;
  try {
    journal = await connection(read.journal, true);
    const sample = () =>
      sampleDeletionRecovery(primary, journal, read.id, read.minimum, read.overdueSeconds);
    const before = await sample();
    const plan = await planPreparedDeletion(primary, before, intent.target);
    if (!intent.apply || plan !== "eligible") {
      console.log(JSON.stringify({ mode: intent.apply ? "apply" : "plan", status: plan }));
      process.exitCode = plan === "eligible" || plan === "already-completed" ? 0 : 1;
      return;
    }
    // Explicit apply creates writers only after a read-only eligibility check.
    primaryWriter = await connection(intent.primaryWriter, false);
    journalWriter = await connection(intent.journalWriter, false);
    // Re-inspect through the actual primary writer, with the reader's verified
    // journal prefix. Never trust solely a prior plan from a different target.
    const current = await sampleDeletionRecovery(
      primaryWriter,
      journal,
      read.id,
      before.journal.head,
      read.overdueSeconds,
    );
    const writer = remoteDeletionJournal(journalWriter, read.id, journalHead(current.journal.head));
    await writer.probe();
    const result = await completePreparedDeletion(primaryWriter, writer, current, intent.target, {
      operationId: intent.target.operationId,
      settled: true,
    });
    if (result !== "completed" && result !== "already-completed") {
      console.log(JSON.stringify({ mode: "apply", status: result }));
      process.exitCode = 1;
      return;
    }
    const after = await sample();
    if ((await planPreparedDeletion(primary, after, intent.target)) !== "already-completed")
      throw new Error("Completion not independently confirmed; inspect before any retry.");
    console.log(JSON.stringify({ mode: "apply", status: result, independentlyVerified: true }));
  } finally {
    await journalWriter?.close();
    await primaryWriter?.close();
    await journal?.close();
    await primary.close();
  }
}

main().catch(() => {
  // An interrupted apply may have committed a prior step. No automatic retry
  // and no raw SQL/driver data. Confirm state in plan mode.
  console.error(
    JSON.stringify({
      status: "verification-or-reconciliation-incomplete",
      action: "inspect-before-retry",
    }),
  );
  process.exitCode = 2;
});
