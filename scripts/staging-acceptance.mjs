/**
 * The signed-in, two-owner acceptance run against a staging site: see
 * docs/staging.md. Makes its own two accounts, whose passwords never leave this
 * process, and deletes one of them through the app.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { journey } from "./smoke-projects.mjs";
import { workJourney } from "./work-journey.mjs";
import {
  createStagingAccounts,
  ownedRows,
  requireProtectedSite,
  stagingConfiguration,
  stagingReady,
  withStagingDatabase,
} from "./staging-target.mjs";

const config = stagingConfiguration(process.env);
const health = await stagingReady(config);
if (config.fullAcceptance) await requireProtectedSite(config.base);
console.log(`Staging is healthy: ${health.version}, commit ${health.commit ?? "unknown"}.`);

await withStagingDatabase(config, async (client, connect) => {
  const rows = async (text, params) => (await client.query(text, params)).rows;
  const journal = async () =>
    (await rows("select high_water::int as head from account_deletion_journal_binding"))[0]?.head;
  const before = await journal();
  // Set by the rehearsal of a host that can have no journal: deletion still has to work.
  const journalless = process.env.APERTURE_STAGING_NO_JOURNAL === "true";
  const accounts = await createStagingAccounts(client);
  const browser = await chromium.launch({
    ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
  });
  try {
    // First, so that deleting this account later has all of it to clean up.
    if (config.scheduleSecret)
      await workJourney(browser, config.base, accounts, {
        client,
        connect,
        secret: config.scheduleSecret,
        headers: config.headers,
      });
    else
      console.log(
        "NOT TESTED: schedules and server jobs. APERTURE_STAGING_SCHEDULE_SECRET is unset.",
      );
    // Without a bound journal the app must refuse to delete an account at all.
    await journey(browser, config.base, accounts, {
      headers: config.headers,
      deletion: before !== undefined || journalless,
      existing: Boolean(config.scheduleSecret),
    });
  } finally {
    await browser.close();
  }

  const owned = (id) => ownedRows(client, id);
  const [first, second] = accounts;
  assert((await owned(second.id)).includes("project_workspaces"), "The other owner lost data");
  if (journalless) {
    assert.equal(before, undefined, "This database has a journal");
    assert.deepEqual(await owned(first.id), [], "Deletion left rows behind");
    const [{ fenced }] = await rows("select aperture_account_deleted($1) as fenced", [first.id]);
    assert(fenced, "Old requests could bring the account back");
    console.log("Without a journal, the deleted account left no rows and stays deleted.");
  } else if (before === undefined) {
    assert((await owned(first.id)).includes("user"), "A refused deletion removed the account");
    console.log("NOT TESTED: account deletion. No journal is bound, so the app refused it.");
  } else {
    assert.deepEqual(await owned(first.id), [], "Deletion left rows behind");
    assert((await journal()) > before, "The journal did not record the deletion");
    console.log("The deleted account left no rows, and the independent journal recorded it.");
  }
});
console.log("Staging acceptance passed.");
