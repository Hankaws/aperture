/**
 * The ways in from Settings to the team console and to Aperture's own administration, in the built
 * app on a real PostgreSQL database: whoever may open one finds it, and nobody else is shown it.
 * Build first.
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import pg from "pg";
import { admin, cleanUp, database, serve } from "./rehearsal.mjs";
import { profile, signIn } from "./smoke-projects.mjs";
import { createStagingAccounts } from "./staging-target.mjs";

const consoles = (page) => page.getByRole("navigation", { name: "Your consoles", exact: true });
const team = (page) => consoles(page).getByRole("link", { name: "Team", exact: true });
const adminLinks = (page) => page.getByRole("link", { name: "Admin", exact: true });
const settingsNav = (page) => page.getByRole("navigation", { name: "Settings", exact: true });

/** Settings, once the server has said what this account may open. */
async function settings(page, base) {
  await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Settings", exact: true }).waitFor();
}

let browser;
let client;
let site;
try {
  const url = await database("consoles");
  site = await serve(8167, url, {
    APERTURE_DEPLOYMENT_MODE: "hosted",
    APERTURE_ADMIN_OWNER_EMAILS: "somebody-else@example.com",
  });
  client = new pg.Client({ connectionString: url.href });
  await client.connect();
  const [one, two] = await createStagingAccounts(client);
  browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM });
  const enter = async (account) => {
    const page = await profile(browser, site.at);
    await signIn(page, site.at, account);
    return page;
  };
  const [first, second] = [await enter(one), await enter(two)];

  await settings(first, site.at);
  assert.equal(await consoles(first).count(), 0);
  assert.equal(await adminLinks(first).count(), 0);
  console.log("Somebody with neither is shown no way in.");

  await client.query(`insert into staff_roles (user_id, role) values ($1, 'support')`, [one.id]);
  await client.query(`insert into billing_orgs (id, name, seats) values ('org_1', 'Harbor', 3)`);
  await client.query(
    `insert into billing_org_members (org_id, user_id, role) values ('org_1', $1, 'member')`,
    [two.id],
  );

  await settings(first, site.at);
  const staffLink = settingsNav(first).getByRole("link", { name: "Admin", exact: true });
  await staffLink.waitFor();
  const links = await settingsNav(first).getByRole("link").allTextContents();
  assert.deepEqual(links.slice(-2), ["Appearance", "Admin"]);
  assert.equal(await adminLinks(first).count(), 1);
  assert.equal(await team(first).count(), 0);
  await staffLink.click();
  await first.waitForURL(`${site.at}/admin`);
  await first.getByRole("heading", { level: 1 }).waitFor();
  assert.equal(await first.getByText("Access denied").count(), 0);
  console.log("Staff go from Settings to the administration.");

  await settings(second, site.at);
  await team(second).waitFor();
  assert.equal(await adminLinks(second).count(), 0);
  await team(second).click();
  await second.waitForURL(`${site.at}/team`);
  await second.getByText("Harbor").first().waitFor();
  await second.goto(`${site.at}/admin`);
  await second.getByRole("heading", { name: "Access denied" }).waitFor();
  console.log(
    "A member of a team goes from Settings to its console, and not to the administration.",
  );

  const hint = (page) => page.getByText(/Staff need a confirmed email address/);
  assert.equal(await hint(second).count(), 0);
  const confirm = (is) =>
    client.query(`update "user" set "emailVerified" = $2 where id = $1`, [two.id, is]);
  await confirm(false);
  await second.goto(`${site.at}/admin`);
  await second.getByRole("heading", { name: "Access denied" }).waitFor();
  await hint(second).waitFor();
  await confirm(true);
  console.log("Somebody whose email was never confirmed is told what staff need.");

  await client.query(`delete from staff_roles where user_id = $1`, [one.id]);
  await settings(first, site.at);
  assert.equal(await consoles(first).count(), 0);
  assert.equal(await adminLinks(first).count(), 0);
  await first.goto(`${site.at}/admin`);
  await first.getByRole("heading", { name: "Access denied" }).waitFor();
  console.log("With the role taken away, the link is gone and the console refuses access.");
} catch (error) {
  console.error(site?.log());
  throw error;
} finally {
  await browser?.close();
  await client?.end();
  await cleanUp();
  await admin.end();
}
