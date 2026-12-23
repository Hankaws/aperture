/**
 * Agents on someone else's server, in the built app on a real PostgreSQL
 * database. The agent is a stand-in on loopback. Build first.
 */
import { chromium } from "playwright";
import pg from "pg";
import { agentFilesJourney } from "./agent-files-journey.mjs";
import { agentPermissionJourney } from "./agent-permission-journey.mjs";
import { startAgentStandIn } from "./agent-stand-in.mjs";
import { externalAgentJourney } from "./external-agent-journey.mjs";
import { admin, cleanUp, database, serve } from "./rehearsal.mjs";
import { createStagingAccounts } from "./staging-target.mjs";

const agents = await Promise.all([startAgentStandIn(), startAgentStandIn()]);
let browser;
let client;
let site;
try {
  const url = await database("agents");
  // Loopback is only allowed on a server someone runs for themselves.
  site = await serve(8164, url, { APERTURE_LOCAL_ENDPOINTS: "1" });
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const [first, second] = await createStagingAccounts(client);
  const [third] = await createStagingAccounts(client);
  browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM });
  // Side by side: each account has its own project and agent, and is the other's stranger.
  await Promise.all([
    externalAgentJourney(browser, site.at, [first, second], { client, agent: agents[0] }),
    agentPermissionJourney(browser, site.at, [second, first], { client, agent: agents[1] }).then(
      () => agentFilesJourney(browser, site.at, third, { client, agent: agents[1] }),
    ),
  ]);
} catch (error) {
  console.error(site?.log());
  throw error;
} finally {
  await browser?.close();
  await client?.end();
  for (const agent of agents) agent.close();
  await cleanUp();
  await admin.end();
}
