/**
 * A site is lost and comes back from its nightly copy (docs/backup.md), with everything real but
 * GitHub: the built app on a real PostgreSQL server, the nightly job, the owner's tool, and a
 * second site with a database and a key of its own. A browser looks for what people had.
 *
 * It builds the app itself, because who gets the copies is part of a build. Build again before
 * the next test.
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import pg from "pg";
import { chromium } from "playwright";
import { nightlyRun, run } from "./nightly-run.mjs";
import { admin, cleanUp, database, ROOT, serve } from "./rehearsal.mjs";
import {
  addNote,
  createProject,
  note,
  openSettings,
  profile,
  signIn,
  switchTo,
} from "./smoke-projects.mjs";
import { createStagingAccounts } from "./staging-target.mjs";
import { savedDemo } from "./work-journey.mjs";

const GITHUB = "https://token.actions.githubusercontent.com";
const REPOSITORY = "4711";
const folder = mkdtempSync(join(tmpdir(), "aperture-backup-"));
const keyFile = join(folder, "key.txt");

/** GitHub's part: it says which repository a run belongs to, signed with a key anybody can read. */
async function startGitHub() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid: "k1" };
  const server = createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url, "http://github");
    if (pathname === "/keys") return res.end(JSON.stringify({ keys: [key] }));
    const value = await new SignJWT({
      repository_id: searchParams.get("repository"),
      repository_visibility: "private",
      ref: "refs/heads/main",
      event_name: "schedule",
    })
      .setProtectedHeader({ alg: "RS256", kid: key.kid })
      .setIssuer(GITHUB)
      .setAudience(searchParams.get("audience"))
      .setIssuedAt()
      .setExpirationTime("5 minutes")
      .sign(privateKey);
    res.end(JSON.stringify({ value }));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => server.close() };
}

/** Loaded into each site: it reads GitHub's keys from there, and reaches nothing outside. */
const asksThere = (github) =>
  `--import data:text/javascript,${encodeURIComponent(`
    const real = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const { href, hostname } = new URL(input instanceof Request ? input.url : input);
      if (href === "${GITHUB}/.well-known/jwks") return real("${github}/keys", init);
      if (hostname === "127.0.0.1") return real(input, init);
      return Promise.reject(new TypeError("Blocked in tests: " + hostname));
    };`)}`;

const tool = (...args) =>
  run("node", ["--experimental-strip-types", "--no-warnings", "scripts/backup.ts", ...args], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, HOME: folder },
  });

async function did(what) {
  const { code, out } = await what;
  assert.equal(code, 0, out);
  return out;
}

const said = async (address, init) => {
  const answer = await fetch(address, { ...init, signal: AbortSignal.timeout(20_000) });
  return { status: answer.status, body: await answer.json() };
};

const models = (page, base) =>
  page.goto(`${base}/settings?tab=models`, { waitUntil: "networkidle" });
const linked = (page) => page.getByText("Linked · 0000");

/** Waits until the account has a project with this in it. "Saved" alone can mean the edit before. */
const savedWith = (page, text) =>
  page.waitForResponse((answer) => {
    const sent = answer.request().postData() ?? "";
    return answer.ok() && sent.includes("baseRevision") && sent.includes(text);
  });

/** What somebody has on the site: a project with a file and a note, and a saved key. */
async function work(browser, base, person) {
  const page = await profile(browser, base);
  await signIn(page, base, person);
  await savedDemo(page);
  const text = `written by ${person.name}`;
  const [project] = await Promise.all([createProject(page, text), savedWith(page, text)]);
  await addNote(await openSettings(page, base, project), `noted by ${person.name}`);
  await models(page, base);
  await page.getByRole("button", { name: "Grok", exact: true }).click();
  await page.getByPlaceholder("xai-…", { exact: true }).fill("xai-not-a-real-key-0000");
  await page.getByRole("button", { name: "Save key" }).click();
  await linked(page).waitFor();
  await page.context().close();
  return { person, project, text };
}

/** Looks for that on another computer, which has nothing of it in its browser. */
async function find(browser, base, { person, project, text }, other) {
  const page = await profile(browser, base);
  await signIn(page, base, person);
  await switchTo(page, project, text, "inherit");
  const settings = await openSettings(page, base, project);
  await note(settings, `noted by ${person.name}`).waitFor();
  assert.equal(await note(settings, `noted by ${other.person.name}`).count(), 0);
  await models(page, base);
  await page.getByRole("button", { name: "Grok", exact: true }).click();
  await page.getByPlaceholder("xai-…", { exact: true }).waitFor();
  assert.equal(await linked(page).count(), 0, "A saved key came along");
  await page.context().close();
}

/** What lies in a database about projects, as somebody who got hold of it would read it. */
async function stored(url) {
  const client = new pg.Client({ connectionString: url.href });
  await client.connect();
  try {
    const { rows } = await client.query(
      `select (select json_agg(p) from user_projects p)::text
           || (select json_agg(w) from project_workspaces w)::text
           || (select json_agg(m) from project_agent_memory m)::text as all_of_it,
         (select count(grok_key)::int from user_settings) as keys`,
    );
    return rows[0];
  } finally {
    await client.end();
  }
}

const github = await startGitHub();
let browser;
let site;
try {
  const key = (await did(tool("key", keyFile))).trim().split("\n").at(-1);
  await did(
    run("npm", ["run", "build"], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        VITE_BACKUP_REPOSITORY: REPOSITORY,
        VITE_BACKUP_KEY: key,
      },
    }),
  );
  const assets = join(ROOT, ".vercel/output/static/assets");
  const heavy = readdirSync(assets).filter((name) =>
    readFileSync(join(assets, name), "utf8").includes(key),
  );
  assert.deepEqual(heavy, [], "Every visitor would load the key for the copies");

  const [lost, next] = await Promise.all([database("lost"), database("next")]);
  const outside = { NODE_OPTIONS: asksThere(github.url) };
  site = await serve(8171, lost, outside);
  assert.match(await (await fetch(`${site.at}/privacy`)).text(), /A copy every night/);
  const client = new pg.Client({ connectionString: lost.href });
  await client.connect();
  const people = await createStagingAccounts(client);
  await client.end();
  browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM });
  const [a, b] = await Promise.all(people.map((person) => work(browser, site.at, person)));

  const night = (repository) =>
    nightlyRun(folder, {
      site: site.at,
      github: github.url,
      env: {
        ACTIONS_ID_TOKEN_REQUEST_URL: `${github.url}/token?repository=${repository}`,
        GITHUB_REPOSITORY_ID: repository,
      },
    });
  assert.equal((await said(`${site.at}/api/backup`, { method: "POST" })).status, 401);
  assert.match((await night("1")).out, /another repository\. The number of this repository is 1\./);
  const copy = await night(REPOSITORY);
  assert.deepEqual([copy.code, copy.kept.length, copy.outputs.wrong], [0, 1, ""], copy.out);
  assert.match(copy.summary, /\| Accounts \| 2 \|\n\| Projects \| 4 \|/);
  const { status, body } = await said(`${site.at}/api/health`);
  assert.deepEqual([status, body.copies.last], [200, new Date().toISOString().slice(0, 10)]);
  assert.equal((await said(`${site.at}/api/restore`)).status, 404, "an open site takes no copy");
  assert.match(await did(tool("check", copy.file, "--key", keyFile)), /2 accounts, 4 projects/);
  console.log("The nightly job fetched a whole copy, and only for its own repository.");

  // The site is gone, with its database and the key that opened it. The next one has its address.
  site.kill();
  const own = {
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    APERTURE_SECRETS_KEY: randomBytes(32).toString("hex"),
  };
  site = await serve(8171, next, { ...outside, ...own, APERTURE_CLOSED: "restore" });
  const restore = ["restore", copy.file, "--key", keyFile, "--site", site.at];
  assert.match(await did(tool(...restore)), /All of it is in .*: 2 accounts, 4 projects/);
  assert.equal((await said(`${site.at}/api/health`)).status, 503, "closed until it is opened");
  site.kill();
  const { all_of_it, keys } = await stored(next);
  assert.equal(keys, 0);
  for (const { name } of people) assert(!all_of_it.includes(`by ${name}`), "It lies there open");

  site = await serve(8171, next, { ...outside, ...own });
  assert.equal((await said(`${site.at}/api/health`)).status, 200);
  await Promise.all([find(browser, site.at, a, b), find(browser, site.at, b, a)]);
  console.log("On a new site everybody found their own projects and notes, and no saved key.");
} catch (error) {
  console.error(site?.log());
  throw error;
} finally {
  await browser?.close();
  github.close();
  await cleanUp();
  await admin.end();
}
