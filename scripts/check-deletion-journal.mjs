/** Read-only operator check. Safe for an approved external alert schedule.
 * Exit 0 healthy; 1 integrity/overdue alert; 2 unable to verify. No PII. */
import { connection, readConfiguration } from "./deletion-recovery-connections.mjs";
import { sampleDeletionRecovery } from "../src/lib/account/deletion-recovery.ts";

async function main() {
  if (process.argv.length !== 2) throw new Error("No arguments expected");
  const config = readConfiguration(process.env);
  const primary = await connection(config.primary, true);
  let journal;
  try {
    journal = await connection(config.journal, true);
    const { report } = await sampleDeletionRecovery(
      primary,
      journal,
      config.id,
      config.minimum,
      config.overdueSeconds,
    );
    // The report only contains aggregate counts and checkpoints, not the
    // observation, digests, user IDs, operation IDs, URLs or query errors.
    console.log(JSON.stringify(report));
    process.exitCode = report.healthy ? 0 : 1;
  } finally {
    await journal?.close();
    await primary.close();
  }
}

main().catch(() => {
  console.error(JSON.stringify({ healthy: false, status: "verification-unavailable" }));
  process.exitCode = 2;
});
