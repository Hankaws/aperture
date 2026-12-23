/**
 * Agents on someone else's server, in the built app on a real PostgreSQL
 * database. The agent is a stand-in on loopback. Build first.
 */
import { chromium } from "playwright";
import pg from "pg";
import { startAgentStandIn } from "./agent-stand-in.mjs";
import { externalAgentJourney } from "./external-agent-journey.mjs";
import { admin, cleanUp, database, serve } from "./rehearsal.mjs";
import { createStagingAccounts } from "./staging-target.mjs";

const agent = await startAgentStandIn();
let browser;
let client;
let site;
try {
  const url = await database("agents");
  // Loopback is only allowed on a server someone runs for themselves.
  site = await serve(8164, url, { APERTURE_LOCAL_ENDPOINTS: "1" });
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const accounts = await createStagingAccounts(client);
  browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM });
  await externalAgentJourney(browser, site.at, accounts, { client, agent });
} catch (error) {
  console.error(site?.log());
  throw error;
} finally {
  await browser?.close();
  await client?.end();
  agent.close();
  await cleanUp();
  await admin.end();
}
