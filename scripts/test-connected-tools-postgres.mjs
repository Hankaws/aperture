/**
 * Writes through a connected MCP tool, in the built app on a real PostgreSQL database.
 * The model and the tool server are stand-ins on loopback. Build first.
 */
import { chromium } from "playwright";
import pg from "pg";
import { connectedToolJourney } from "./connected-tool-journey.mjs";
import { startModelStandIn, startToolStandIn } from "./model-stand-in.mjs";
import { admin, cleanUp, database, serve } from "./rehearsal.mjs";
import { createStagingAccounts } from "./staging-target.mjs";

const [model, tools] = await Promise.all([startModelStandIn(), startToolStandIn()]);
let browser;
let client;
let site;
try {
  const url = await database("tools");
  site = await serve(8166, url, {
    APERTURE_MODEL: "",
    APERTURE_TEST_MODEL_URL: model.url,
    APERTURE_TEST_TOOLS_URL: tools.url,
    NODE_OPTIONS: `--import ${new URL("model-stand-in.mjs", import.meta.url)}`,
  });
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const [owner] = await createStagingAccounts(client);
  browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM });
  await connectedToolJourney(browser, site.at, owner, { model, tools });
} catch (error) {
  console.error(site?.log());
  throw error;
} finally {
  await browser?.close();
  await client?.end();
  model.close();
  tools.close();
  await cleanUp();
  await admin.end();
}
