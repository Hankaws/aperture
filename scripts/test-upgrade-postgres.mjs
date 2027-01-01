/**
 * Upgrading from the released version, on one real PostgreSQL database.
 *
 * A deploy migrates the database before the new version takes traffic, so the
 * released app keeps running on the new schema, and a tab opened on it can stay
 * open for days. Runs both real builds in turn on one address and checks, in a
 * browser, that nothing saved or deleted on the way is lost or left behind.
 *
 *   node scripts/test-upgrade-postgres.mjs <built checkout of the released version>
 *
 * Build both checkouts first. Loopback, synthetic accounts, no outside requests.
 */
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { hashPassword } from "better-auth/crypto";
import { chromium } from "playwright";
import {
  editor,
  fixtureAccounts,
  previewAnnounced,
  profile,
  signIn,
  stop,
  switcher,
  waitFor,
} from "./smoke-projects.mjs";
import { stagingSchema } from "./staging-db.mjs";
import { testBrowserOptions } from "./test-browser.mjs";

const NEW = fileURLToPath(new URL("..", import.meta.url));
const OLD = resolve(process.argv[2] ?? "");
/** The last migration in the released version. */
const RELEASED = "0060";
const PORT = 8151;
const BASE = `http://127.0.0.1:${PORT}`;
const FILE = "upgrade-marker.txt";
const secrets = { auth: randomBytes(32).toString("hex"), keys: randomBytes(32).toString("hex") };

assert(
  process.argv[2] && existsSync(join(OLD, ".vercel/output")),
  "Pass a built released checkout",
);
assert(existsSync(join(NEW, ".vercel/output")), "Build this checkout first");

async function serve(root, databaseUrl) {
  const child = spawn(
    "npm",
    ["run", "preview", "--", "--host", "127.0.0.1", "--port", String(PORT), "--strictPort"],
    {
      cwd: root,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CI: "true",
        DATABASE_URL: databaseUrl,
        BETTER_AUTH_URL: BASE,
        BETTER_AUTH_SECRET: secrets.auth,
        APERTURE_SECRETS_KEY: secrets.keys,
        VITE_AUTH_ENABLED: "true",
        APERTURE_MODEL: "replay",
        // As on Grok's hosting, where an account can be deleted without a journal.
        GROK_PROJECT_ID: "rehearsal",
        // This is an isolated, loopback community rehearsal, not a hosted deployment.
        APERTURE_DEPLOYMENT_MODE: "self-hosted",
      },
    },
  );
  let log = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => (log = (log + chunk).slice(-6000)));
  child.recent = () => log;
  await waitFor("The server did not become ready", async () => {
    assert(child.exitCode === null, log);
    assert(previewAnnounced(log, PORT));
    assert.equal((await fetch(`${BASE}/api/health`)).status, 200);
  });
  return child;
}

async function openProject(page) {
  const demo = page.getByRole("button", { name: "Try the demo" });
  await demo.waitFor({ state: "visible" });
  await demo.click();
  await page.locator(".file-tree").waitFor({ state: "visible" });
}

async function addMarker(page, text) {
  await page.getByRole("button", { name: "New file", exact: true }).click();
  await page.getByPlaceholder("src/lib/new.ts").fill(FILE);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await type(page, text);
}

async function type(page, text) {
  await editor(page).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text);
  await waitFor("The editor did not take the text", async () => {
    assert.equal(await editor(page).innerText(), text);
  });
}

async function openMarker(page) {
  await page
    .locator(".file-tree")
    .getByRole("button", { name: /^upgrade-marker\.txt(?: Unsaved)?$/ })
    .click();
  await editor(page).waitFor({ state: "visible" });
  return editor(page).innerText();
}

const accounts = fixtureAccounts();
const db = await stagingSchema({ through: RELEASED });
const browser = await chromium.launch(testBrowserOptions());
let server;
try {
  const ids = [];
  for (const { name, email, password } of accounts) {
    const id = `upgrade_${randomBytes(8).toString("hex")}`;
    ids.push(id);
    await db.rows(
      `insert into "user"("id","name","email","emailVerified") values ($1,$2,$3,true)`,
      [id, name, email],
    );
    await db.rows(
      `insert into "account"("id","accountId","providerId","userId","password","createdAt","updatedAt") values ($1,$2,'credential',$2,$3,now(),now())`,
      [`acc_${id}`, id, await hashPassword(password)],
    );
  }
  const saved = async (id) =>
    (await db.rows("select max(revision)::int r from project_workspaces where user_id=$1", [id]))[0]
      .r ?? 0;
  const savedAfter = (id, before) =>
    waitFor("The app did not save", async () => assert((await saved(id)) > before));

  const projects = async (id) =>
    (await db.rows("select count(*)::int n from user_projects where user_id=$1", [id]))[0].n;

  server = await serve(OLD, db.url);
  const [ann, bob] = [await profile(browser, BASE), await profile(browser, BASE)];
  for (const [i, page] of [ann, bob].entries()) {
    await signIn(page, BASE, accounts[i]);
    await openProject(page);
    await addMarker(page, "before-the-upgrade");
    await savedAfter(ids[i], 0);
  }
  console.log("Two people saved work on the released version.");

  const { stdout } = await promisify(execFile)(
    "node",
    ["--experimental-strip-types", "scripts/migrate.mjs"],
    { cwd: NEW, env: { PATH: process.env.PATH, DATABASE_URL: db.url } },
  );
  console.log(stdout.trim().split("\n").at(-1));

  const text = "saved-by-the-released-version-after-migrating";
  const before = await saved(ids[0]);
  await type(ann, text);
  await savedAfter(ids[0], before);
  assert.equal(await projects(ids[0]), 1);

  await bob.goto(BASE + "/settings?tab=plan", { waitUntil: "networkidle" });
  await bob.getByLabel("Type delete to confirm").fill("delete");
  await bob.getByRole("button", { name: "Delete account", exact: true }).click();
  await waitFor("The released app did not delete the account", async () => {
    assert.deepEqual(await db.rows('select 1 from "user" where "id"=$1', [ids[1]]), []);
  });
  assert.equal(await projects(ids[1]), 0, "A deleted account left its files behind");
  console.log(
    "The released version kept working on the new schema, and its deletion was complete.",
  );

  await stop(server);
  server = await serve(NEW, db.url);
  const phone = await profile(browser, BASE);
  await signIn(phone, BASE, accounts[0]);
  await switcher(phone).waitFor({ state: "visible" });
  assert.equal(await openMarker(phone), text);
  console.log("Another device opened the newest work in the new version.");

  // The tab from before the upgrade. Whether it can still save or not, its work has to be there
  // once the page is loaded again, in the same project.
  const later = "typed-into-a-tab-left-open";
  const last = await saved(ids[0]);
  await type(ann, later);
  await waitFor("The tab left open neither saved nor said so", async () =>
    assert(
      (await saved(ids[0])) > last ||
        (await ann.getByTitle(/The last save did not go through/).isVisible()),
    ),
  );
  await ann.goto(BASE + "/app", { waitUntil: "networkidle" });
  await switcher(ann).waitFor({ state: "visible" });
  assert.equal(await openMarker(ann), later);
  await savedAfter(ids[0], last);
  assert.equal(await projects(ids[0]), 1, "Returning made a second copy of the project");
  console.log("A tab left open kept its work and saved it to the same project.");

  // Going back and forward again: each version opens and saves what the other one saved.
  for (const [root, seen, next] of [
    [OLD, later, "saved-after-going-back"],
    [NEW, "saved-after-going-back", "saved-after-coming-forward"],
  ]) {
    await stop(server);
    server = await serve(root, db.url);
    const page = await profile(browser, BASE);
    await signIn(page, BASE, accounts[0]);
    await switcher(page).waitFor({ state: "visible" });
    assert.equal(await openMarker(page), seen);
    const until = await saved(ids[0]);
    await type(page, next);
    await savedAfter(ids[0], until);
    assert.equal(await projects(ids[0]), 1);
  }
  console.log("Going back works, and coming forward again: nothing saved on the way is lost.");
} catch (error) {
  console.error(server?.recent());
  throw error;
} finally {
  await browser.close();
  await stop(server);
  await db.drop();
}
