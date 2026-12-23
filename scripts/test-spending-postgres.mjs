/**
 * Stopping paid work, and the limits on it, in the built app on a real PostgreSQL
 * database. The paid model is a stand-in on loopback: no provider is reached and
 * nothing is spent. Build first.
 */
import pg from "pg";
import { startModelStandIn } from "./model-stand-in.mjs";
import { admin, cleanUp, database, SCHEDULE_SECRET, serve } from "./rehearsal.mjs";
import { spendingJourney } from "./spending-journey.mjs";
import { createStagingAccounts } from "./staging-target.mjs";
import { launchTestBrowser } from "./test-browser.mjs";

const model = await startModelStandIn();
let browser;
let client;
let site;
try {
  const url = await database("spending");
  site = await serve(8163, url, {
    APERTURE_MODEL: "",
    APERTURE_TEST_MODEL_URL: model.url,
    NODE_OPTIONS: `--import ${new URL("model-stand-in.mjs", import.meta.url)}`,
  });
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const [owner] = await createStagingAccounts(client);
  browser = await launchTestBrowser(site.at);
  await spendingJourney(browser, site.at, owner, { client, secret: SCHEDULE_SECRET, model });
} catch (error) {
  console.error(site?.log());
  throw error;
} finally {
  await browser?.close();
  await client?.end();
  model.close();
  await cleanUp();
  await admin.end();
}
