/** Restricted operator CLI; defaults to read-only plan. No service access,
 * provider calls, journal mutation, automatic retry or traffic enablement. */
import { readdir } from "node:fs/promises";
import { connection } from "./deletion-recovery-connections.mjs";
import { restoreConfiguration } from "./isolated-restore-config.mjs";
import {
  assertRestoreIsolation,
  inspectIsolatedRestore,
  replayIsolatedRestore,
} from "../src/lib/account/isolated-recovery.ts";

async function main() {
  const config = restoreConfiguration(process.env, process.argv.slice(2));
  const expectedMigrations = (await readdir(new URL("../migrations/", import.meta.url)))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const journal = await connection(config.journal, true);
  let primary;
  try {
    primary = await connection(config.primary, config.mode !== "apply");
    const options = {
      ledgerId: config.id,
      exactHead: config.exactHead,
      recoveryId: config.identity.marker,
      expectedMigrations,
      assertIsolated: () => assertRestoreIsolation(primary, config.identity),
    };
    const plan = await inspectIsolatedRestore(primary, journal, options);
    if (config.mode !== "apply" || plan.status === "blocked") {
      console.log(JSON.stringify({ mode: config.mode, ...plan }));
      process.exitCode =
        plan.status === "blocked" ||
        (config.mode === "verify" && plan.status !== "database-quarantined")
          ? 1
          : 0;
      return;
    }
    const result = await replayIsolatedRestore(primary, journal, options, {
      exactHead: config.exactHead,
      isolationAndExternalReview: true,
      passwords: config.passwords,
    });
    console.log(JSON.stringify({ mode: "apply", ...result }));
  } finally {
    await primary?.close();
    await journal.close();
  }
}

main().catch(() => {
  // A failed verification or lost commit response is not proof of rollback.
  // Leave external access isolation in place and inspect, never blindly retry.
  console.error(
    JSON.stringify({
      status: "verification-or-replay-incomplete",
      trafficAuthorized: false,
      action: "keep-isolated-inspect-before-retry",
    }),
  );
  process.exitCode = 2;
});
