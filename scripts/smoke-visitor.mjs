#!/usr/bin/env node
/**
 * Launch smoke test: the path a new visitor takes on the live site, with
 * sign-in on, against a production build.
 *
 *   npm run build && npm run smoke            # serves the build itself
 *   node scripts/smoke-visitor.mjs http://127.0.0.1:8096   # a server you started
 *
 * scripts/e2e-demo.mjs covers the editor with sign-in off. This covers what
 * only the signed-in site does: every public page on a laptop and a phone,
 * email sign-up closed (no form, and the API refuses it), sign-in with an
 * existing password account, Composer on the public demo host playing recordings, the server
 * refusing a paid plan, the project saved to the account and opened on a
 * second device, an agent token checking a change through the MCP server,
 * Composer on any other host refusing to run without the visitor's own key, and
 * the anonymous counts (a server of its own only): a result's picture saved and
 * "Check every new change" pressed after an example are counted, and nothing is
 * with tracking declined.
 *
 * When it serves the build itself it sets BETTER_AUTH_URL to the URL it serves
 * (Better Auth only trusts origins it knows) and a decoy XAI_API_KEY, so the
 * last check proves a key in the server's environment is never spent on a
 * visitor. A server you start yourself needs the same, and no APERTURE_MODEL.
 *
 * New accounts are made only with Google or X, which a runner cannot sign in
 * to, so the smoke's two password accounts are handed to the server in
 * APERTURE_TEST_PASSWORD_ACCOUNTS, which it honours only with no DATABASE_URL
 * and a loopback BETTER_AUTH_URL (see src/lib/auth/email-password.ts). Against
 * a server you started, set the same variable for both and the smoke uses it.
 * Sign in with Grok: when it serves the build itself it also runs a stand-in for
 * Grok's gate, which serves the key that signs `x-grok-identity`, and points the
 * server at it with GROK_GATE_ORIGIN. A browser whose every request carries a
 * signed identity, as behind the real gate, must end up signed in with no click.
 *
 * Set PW_CHROMIUM to use a browser binary that is already installed.
 */
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SignJWT, exportJWK } from "jose";
import { chromium } from "playwright";
import { answer, startModelStandIn, told } from "./model-stand-in.mjs";
import { pageOverflow, testBrowserOptions } from "./test-browser.mjs";

const PUBLIC_DEMO_HOST = "aperturesais.grok.me";
const OWN_PORT = 8096;
const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const benchCases = JSON.parse(
  readFileSync(new URL("../src/lib/bench/results.json", import.meta.url), "utf8"),
).cases.length;

const appVersion = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;
const given = process.argv[2]?.replace(/\/$/, "");
const base = given ?? `http://127.0.0.1:${OWN_PORT}`;
const failures = [];

function check(ok, what) {
  console.log(`${ok ? "✓" : "✗"} ${what}`);
  if (!ok) failures.push(what);
  return ok;
}

/** Uncaught errors and console errors, minus resources a sandboxed runner cannot load. */
function watch(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !/Failed to load resource|ERR_(CERT|TUNNEL|NAME)/.test(m.text())) {
      errors.push(m.text().slice(0, 200));
    }
  });
  return errors;
}

function clean(errors, where) {
  check(errors.length === 0, `${where}: console is clean${errors.length ? `: ${errors[0]}` : ""}`);
  errors.length = 0;
}

async function bodyText(page) {
  return page.locator("body").innerText();
}

async function waitForText(page, pattern, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (pattern.test(await bodyText(page))) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

/** A browser profile; on the demo host every request to the app carries the live site's forwarded host. */
async function profile(browser, { demoHost, phone = false, userAgent }) {
  const context = await browser.newContext({
    ...(phone
      ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
      : { viewport: { width: 1440, height: 900 } }),
    ...(userAgent ? { userAgent } : {}),
  });
  if (demoHost) {
    await context.route(`${base}/**`, (route) =>
      route.continue({
        headers: { ...route.request().headers(), "x-forwarded-host": PUBLIC_DEMO_HOST },
      }),
    );
  }
  return context;
}

async function emailSignIn(page, account) {
  await page.goto(`${base}/login?next=%2Fapp`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Have an Aperture password? Sign in with email" }).click();
  await page.getByPlaceholder("you@studio.dev").fill(account.email);
  await page.getByPlaceholder("Password").fill(account.password);
  await page.locator("form").getByRole("button", { name: "Sign in with email" }).click();
  return page.waitForURL(/\/app$/, { timeout: 30_000 }).then(
    () => true,
    () => false,
  );
}

/** The editor opens empty. The demo is one click, and then Composer's examples send. */
async function openDemo(page) {
  const start = page.locator("[data-project-start]");
  await start.waitFor({ state: "visible", timeout: 15_000 }).catch(() => {});
  if (await start.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Try the demo" }).click();
    await start.waitFor({ state: "hidden", timeout: 10_000 });
  }
}

/**
 * A stand-in for Grok's gate: it serves the public key at /__gate/identity-key, as the real one
 * does, and signs identities with the private half. With no GROK_PROJECT_ID the server is a
 * workspace preview, so the token's audience is "preview" and its issuer is this origin.
 */
async function startGate() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const kid = `smoke-${stamp}`;
  const jwk = { ...(await exportJWK(publicKey)), alg: "EdDSA", use: "sig", kid };
  const server = createServer((req, res) => {
    if (req.url !== "/__gate/identity-key") {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ keys: [jwk] }));
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const token = (claims) => {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT(claims)
      .setProtectedHeader({ alg: "EdDSA", kid })
      .setIssuer(origin)
      .setAudience("preview")
      .setIssuedAt(now)
      .setExpirationTime(now + 300)
      .sign(privateKey);
  };
  return { server, origin, token };
}

/**
 * A stand-in for Grok's sign-in with Google: it sends everybody straight back as `broker.person`.
 */
async function startBroker() {
  const broker = { person: { sub: "", email: "", email_verified: true, name: "From Google" } };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://broker");
    const json = (body) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/api/auth/oauth2/authorize") {
      const back = new URL(url.searchParams.get("redirect_uri"));
      back.searchParams.set("code", "smoke");
      back.searchParams.set("state", url.searchParams.get("state"));
      res.writeHead(302, { location: back.href }).end();
    } else if (url.pathname === "/api/auth/oauth2/token") {
      const part = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
      json({
        access_token: "smoke",
        token_type: "Bearer",
        expires_in: 300,
        // Read as it comes: the server asked for it itself, so nobody could have changed it.
        id_token: `${part({ alg: "HS256", typ: "JWT" })}.${part(broker.person)}.${part("smoke")}`,
      });
    } else res.writeHead(404).end();
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return Object.assign(broker, { server, origin: `http://127.0.0.1:${server.address().port}` });
}

async function startOwnServer() {
  const env = {
    ...process.env,
    BETTER_AUTH_URL: base,
    XAI_API_KEY: "smoke-decoy-key-never-used",
    APERTURE_TEST_PASSWORD_ACCOUNTS: JSON.stringify(accounts),
    GROK_GATE_ORIGIN: gate.origin,
    // Only the verified identity from the loopback gate below is staff on this test server.
    APERTURE_ADMIN_OWNER_EMAILS: `grok-${stamp}@example.com`,
    GROK_AUTH_ISSUER: broker.origin,
    GROK_AUTH_CLIENT_ID: "smoke",
    GROK_AUTH_CLIENT_SECRET: "smoke-client-secret",
    // So a person can save the stand-in model on this computer as their own endpoint.
    APERTURE_LOCAL_ENDPOINTS: "1",
  };
  for (const name of [
    "APERTURE_MODEL",
    "APERTURE_PUBLIC_DEMO",
    "VITE_PUBLIC_HOSTNAME",
    "DATABASE_URL",
    "GROK_PROJECT_ID",
  ])
    delete env[name];
  const server = spawn(
    "npm",
    ["run", "preview", "--", "--host", "127.0.0.1", "--port", String(OWN_PORT), "--strictPort"],
    {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: true,
    },
  );
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) break;
    const up = await fetch(`${base}/`).then(
      (r) => r.ok,
      () => false,
    );
    if (up) return server;
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.error(log);
  stopOwnServer(server);
  throw new Error(`The build did not come up on ${base}. Run npm run build first.`);
}

function stopOwnServer(server) {
  if (!server || server.exitCode !== null) return;
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {
    server.kill("SIGTERM");
  }
}

const stamp = Date.now();
// The visitor, and a second account for another host. Fresh unless a server you started was given its own.
const accounts = process.env.APERTURE_TEST_PASSWORD_ACCOUNTS
  ? JSON.parse(process.env.APERTURE_TEST_PASSWORD_ACCOUNTS)
  : [
      { name: "Smoke", email: `smoke-${stamp}@example.com`, password: `smoke-${stamp}-password` },
      {
        name: "Smoke two",
        email: `smoke-${stamp}-2@example.com`,
        password: `smoke-${stamp}-password`,
      },
      {
        name: "Smoke three",
        email: `smoke-${stamp}-3@example.com`,
        password: `smoke-${stamp}-password`,
      },
    ];
const [visitor, other, unconfirmed] = accounts;
const gate = given ? null : await startGate();
const broker = given ? null : await startBroker();
const server = given ? null : await startOwnServer();
const ownModel = given ? null : await startModelStandIn();
const browser = await chromium.launch(testBrowserOptions());
const marker = `// smoke ${stamp}: saved to the account`;

try {
  // 0. The deployment says it is whole: its database reachable, every migration it ships run
  // there, and this version. Against the live site after a release, this is the release landing.
  const health = await fetch(`${base}/api/health`).then(
    async (r) => ({ status: r.status, body: await r.json().catch(() => null) }),
    () => ({ status: 0, body: null }),
  );
  check(
    health.status === 200 &&
      health.body?.ok === true &&
      health.body.migrations?.pending?.length === 0,
    `/api/health is ok${health.body?.problems?.length ? `: ${health.body.problems.join(" ")}` : health.status === 200 ? "" : ` (answered ${health.status})`}`,
  );
  check(
    health.body?.version === appVersion,
    `/api/health says version ${appVersion}${health.body?.version && health.body.version !== appVersion ? `, not ${health.body.version}` : ""}`,
  );
  if (!given) {
    const asked = await fetch(`${base}/api/health`, {
      headers: { "x-forwarded-for": "198.51.100.1", "cf-connecting-ip": "203.0.113.9" },
    }).then((r) => r.text());
    check(
      /"header":"x-forwarded-for","code":"[0-9a-f]{8}","others":\["cf-connecting-ip"\]/.test(
        asked,
      ) && !/198\.51|203\.0/.test(asked),
      "/api/health names the header a visitor's address was read from, and never the address",
    );
  }

  // 1. Every public page, signed out, on a laptop and a phone.
  const pages = [
    [
      "/",
      /Open-source, deterministic checks for AI-written pull requests—no LLM guessing[.] See exact failures, and what still needs human review[.]/,
    ],
    ["/benchmark", new RegExp(`with ${benchCases} edits an agent might stage`)],
    ["/proof", /137 real agent pull requests/],
    ["/pricing", /Hobby is free and open source\. You bring your own model key/],
    ["/agents", /Your agent writes the change\. Aperture checks it first\./],
    [
      "/agent-check",
      /Open-source, deterministic checks for AI agents.{1,2}pull requests, before they merge\./,
    ],
    ["/bot", /The coding bot that checks before it pushes\./],
    [
      "/docs",
      /Keep your editor\. Add the check: on a pull request, in the editor, or from your own\s+agent\./,
    ],
    ["/changelog", new RegExp(pkg.version.replace(/\./g, "\\."))],
    ["/security", /security/i],
    ["/privacy", /privacy/i],
    ["/terms", /terms/i],
    ["/login?error=account_not_linked", /Report it privately/],
  ];
  for (const phone of [false, true]) {
    const context = await profile(browser, { demoHost: true, phone });
    const page = await context.newPage();
    const errors = watch(page);
    const device = phone ? "phone" : "laptop";
    for (const [path, expected] of pages) {
      await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
      const text = await bodyText(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      check(
        expected.test(text) && overflow <= 0,
        `${device} ${path} renders${overflow > 0 ? `, but scrolls sideways ${overflow}px` : ""}`,
      );
    }
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    check(
      (await page.getByRole("link", { name: `v${pkg.version} changelog` }).count()) > 0,
      `${device} footer shows v${pkg.version}`,
    );
    clean(errors, `${device} public pages`);
    await context.close();
  }

  // 1b. The anonymous counts (src/lib/event-counts.ts), only on a server on this computer, so a
  // real site's counts never get the smoke's. A visitor opens the example on /check, checks a pull request
  // (the test site's recorded one, as GitHub is not read here) and presses "Check every new
  // change": the server takes `add-after-example`. A browser that asks not to be tracked
  // (Global Privacy Control) sends no count at all.
  if (/^(localhost|127\.|\[::1\]$)/.test(new URL(base).hostname)) {
    for (const declines of [false, true]) {
      const who = declines ? "a visitor who declines tracking" : "a visitor";
      const context = await profile(browser, { demoHost: true });
      if (declines)
        await context.addInitScript(() =>
          Object.defineProperty(Navigator.prototype, "globalPrivacyControl", { get: () => true }),
        );
      const page = await context.newPage();
      const errors = watch(page);
      const sent = [];
      page.on("request", (req) => {
        const body = req.method() === "POST" ? (req.postData() ?? "") : "";
        const event =
          /example-home|example-check|check-after-example|add-after-example|result-shared|shared-opened/.exec(
            body,
          );
        if (event) sent.push(event[0]);
      });
      await page.goto(`${base}/check`, { waitUntil: "networkidle" });
      const example = declines
        ? null
        : page.waitForResponse(
            (res) =>
              res.request().method() === "POST" &&
              (res.request().postData() ?? "").includes("example-check"),
            { timeout: 20000 },
          );
      await page.locator("summary").filter({ hasText: "What a result looks like" }).click();
      if (example)
        check(
          (await example.catch(() => null))?.ok() === true,
          who + ": opening the check example is counted",
        );
      // Opened from a link someone passed on: `shared-opened`, and the address drops the marker.
      const opened = declines
        ? null
        : page.waitForResponse(
            (res) =>
              res.request().method() === "POST" &&
              (res.request().postData() ?? "").includes("shared-opened"),
            { timeout: 20_000 },
          );
      await page.goto(`${base}/check?pr=example/harbor-api/pull/12&from=share`, {
        waitUntil: "networkidle",
      });
      if (opened) {
        const res = await opened.catch(() => null);
        check(
          res?.ok() === true,
          `${who}: opening a passed-on link is counted${res ? ` (answered ${res.status()})` : ", but nothing was sent"}`,
        );
      }
      await page
        .waitForURL((url) => !url.search.includes("from="), { timeout: 10_000 })
        .catch(() => {});
      check(!page.url().includes("from="), `${who}: the passed-on marker leaves the address`);
      const shown = await page
        .locator("[data-pull-check] [data-add-agent-check]")
        .first()
        .waitFor({ timeout: 30_000 })
        .then(
          () => true,
          () => false,
        );
      if (!check(shown, `${who}: a checked pull request offers Check every new change`)) {
        await context.close();
        continue;
      }
      // Saving the result's picture passes it on: `result-shared`.
      const saved = declines
        ? null
        : page.waitForResponse(
            (res) =>
              res.request().method() === "POST" &&
              (res.request().postData() ?? "").includes("result-shared"),
            { timeout: 20_000 },
          );
      await page
        .locator("[data-pull-check]")
        .getByRole("button", { name: "Save as image" })
        .click();
      if (saved) {
        const res = await saved.catch(() => null);
        check(
          res?.ok() === true,
          `${who}: saving a result's picture is counted${res ? ` (answered ${res.status()})` : ", but nothing was sent"}`,
        );
      }
      const took = declines
        ? null
        : page.waitForResponse(
            (res) =>
              res.request().method() === "POST" &&
              (res.request().postData() ?? "").includes("add-after-example"),
            { timeout: 20_000 },
          );
      await page
        .locator("[data-add-agent-check]")
        .getByRole("link", { name: "Check every new change" })
        .click();
      if (took) {
        const res = await took.catch(() => null);
        check(
          res?.ok() === true,
          `${who}: Check every new change after an example is counted${res ? ` (answered ${res.status()})` : ", but nothing was sent"}`,
        );
        check(sent.includes("add-after-example"), `${who}: Check every new change is counted`);
      } else {
        await page.waitForTimeout(3000);
        check(
          sent.length === 0,
          `${who}: nothing is counted${sent.length ? `, but ${sent.join(", ")} was sent` : ""}`,
        );
      }
      clean(errors, `${who}, counts`);
      await context.close();
    }
  }

  // 1c. What a slow phone shows before the page's scripts are there, which can take seconds, and
  // what a person does with it by then: the words are there to read, and nothing they did is lost.
  if (/^(localhost|127\.|\[::1\]$)/.test(new URL(base).hostname)) {
    const link = "https://github.com/example/harbor-api/pull/12";
    const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
    const bare = await browser.newContext({ ...phone, javaScriptEnabled: false });
    const page = await bare.newPage();
    for (const path of ["/", "/about"]) {
      await page.goto(`${base}${path}`);
      await page.waitForTimeout(1500);
      const unseen = await page.evaluate(() =>
        [...document.querySelectorAll("main :is(h1, h2, h3, p), .mo-line > span")]
          .filter(
            (el) =>
              el.textContent.trim() &&
              !el.closest("[aria-hidden=true], details:not([open]) > :not(summary)") &&
              (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) ||
                (el.matches(".mo-line > span") && getComputedStyle(el).transform !== "none")),
          )
          .map((el) => el.textContent.trim().slice(0, 40)),
      );
      check(
        unseen.length === 0,
        `${path} can be read before its scripts are there${unseen.length ? `, but not ${unseen.length} texts, such as "${unseen[0]}"` : ""}`,
      );
    }
    await page.goto(`${base}/check`);
    await page.locator("#pull-link").fill(link);
    await page.getByRole("button", { name: "Check it" }).click();
    check(
      new URL(page.url()).searchParams.get("pr") === link,
      `a link sent before /check has its scripts opens its check (${page.url()})`,
    );
    await page.goto(`${base}/app`);
    check(
      await page
        .getByText("Opening the editor…")
        .waitFor({ timeout: 5000 })
        .then(
          () => true,
          () => false,
        ),
      "the editor says that it is opening until its scripts are there",
    );
    await bare.close();

    const context = await profile(browser, { demoHost: true, phone: true });
    // A tap on a button before the scripts are there is done once they are, and only the last one.
    for (const [taps, wanted] of [
      [["Dark mode", "Menu"], { menu: true, light: false }],
      [["Menu", "Dark mode"], { menu: false, light: true }],
    ]) {
      const tab = await context.newPage();
      const errors = watch(tab);
      let arrive;
      const tapped = new Promise((ok) => (arrive = ok));
      await tab.route(/\/assets\/.*\.js/, async (route) => {
        await tapped;
        await route.fallback();
      });
      await tab.goto(`${base}/`, { waitUntil: "commit" });
      for (const name of taps) await tab.getByLabel(name).or(tab.getByText(name)).first().tap();
      arrive();
      await tab.waitForLoadState("networkidle");
      const got = {
        menu: await tab.getByRole("navigation", { name: "Pages" }).isVisible(),
        light: await tab.evaluate(() => document.documentElement.dataset.theme === "light"),
      };
      check(
        got.menu === wanted.menu && got.light === wanted.light,
        `${taps.join(", then ")} tapped before the scripts are there: the last one is done once they are (${JSON.stringify(got)})`,
      );
      clean(errors, "an early tap");
      await tab.evaluate(() => localStorage.clear());
      await tab.close();
    }
    for (const who of ["a visitor", "a person who is signed in"]) {
      const tab = await context.newPage();
      if (who !== "a visitor") await emailSignIn(tab, other);
      const errors = watch(tab);
      // The page's scripts wait until the link is in the field.
      let arrive;
      const typed = new Promise((ok) => (arrive = ok));
      await tab.route(/\/assets\/.*\.js/, async (route) => {
        await typed;
        await route.fallback();
      });
      await tab.goto(`${base}/check`, { waitUntil: "commit" });
      const field = tab.locator("#pull-link");
      await field.click();
      await tab.keyboard.type(link);
      arrive();
      await tab.waitForLoadState("networkidle");
      check(
        (await field.inputValue()) === link &&
          (await field.evaluate((el) => el === document.activeElement)),
        `${who}: a link pasted before /check has its scripts stays (it holds "${await field.inputValue()}")`,
      );
      const reads = [];
      tab.on("request", (req) => {
        if (/_serverFn/.test(req.url()) && /harbor-api/.test(req.postData() ?? ""))
          reads.push(req.url());
      });
      await tab.goto(`${base}/check?pr=example/harbor-api/pull/12`);
      await tab.locator("[data-pull-check]").waitFor({ timeout: 30_000 });
      await tab.waitForLoadState("networkidle");
      check(reads.length === 1, `${who}: a check's link reads it once (${reads.length} times)`);
      // Back to the form while a check is read: it takes the next link.
      await tab.goto(`${base}/check`, { waitUntil: "networkidle" });
      let answer;
      const left = new Promise((ok) => (answer = ok));
      await tab.route(/_serverFn/, async (route) => {
        if (/harbor-api/.test(route.request().postData() ?? "")) await left;
        await route.fallback().catch(() => {});
      });
      await field.fill(link);
      const checking = tab.waitForRequest(
        (req) => /_serverFn/.test(req.url()) && /harbor-api/.test(req.postData() ?? ""),
      );
      await tab.getByRole("button", { name: "Check it" }).click();
      await tab.waitForURL(/pr=/);
      await checking;
      await tab.goBack();
      await tab.waitForURL((url) => !url.search);
      check(
        (await tab
          .getByRole("button", { name: "Check it" })
          .and(tab.locator(":enabled"))
          .waitFor({ timeout: 5000 })
          .then(
            () => true,
            () => false,
          )) && (await field.inputValue()) === link,
        `${who}: Back while a check is read leaves a form that can be sent again`,
      );
      answer();
      clean(errors, `${who}, /check on a slow phone`);
      await tab.close();
    }
    await context.close();
  }

  // The rest needs sign-in, which a build made with VITE_AUTH_ENABLED=false does not have.
  {
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    await page.goto(`${base}/settings`, { waitUntil: "networkidle" });
    const signInOn = /\/login/.test(page.url());
    await context.close();
    if (!check(signInOn, "signed out, /settings sends you to sign in")) {
      throw new Error(
        "This build has sign-in off. Build without VITE_AUTH_ENABLED=false and run again.",
      );
    }
  }

  // The signed-out demo on the live site's host: a red check is a hard stop, with Send back and no Apply anyway.
  {
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    // The editor opens empty: the sample project and its examples are behind Try the demo.
    await openDemo(page);
    await page.getByText("Make listTasks return a number", { exact: true }).first().click();
    const build = page.locator("button:visible", { hasText: /^Build it$/ });
    const planned = await build
      .first()
      .waitFor({ timeout: 60_000 })
      .then(
        () => true,
        () => false,
      );
    if (planned) await build.last().click();
    const held = await waitForText(page, /Held back: this change fails \d+ of \d+ checks/, 90_000);
    check(held, "signed out, the demo's red change is held back");
    check(
      held &&
        (await page.locator('[data-apply="anyway"]').count()) === 0 &&
        (await page.getByRole("button", { name: /^Apply anyway/ }).count()) === 0,
      "signed out, a red check offers no Apply anyway",
    );
    check(
      held && (await page.getByRole("button", { name: "Send back" }).first().isVisible()),
      "signed out, Send back is the way on from a red check",
    );
    // With no account to save to, an edit stays in this browser: that is no failure.
    await page.locator(".cm-content").first().click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("// a visitor's line\n");
    await page.waitForTimeout(4_000);
    const said = await bodyText(page);
    check(
      /This browser only/.test(said) && !/Not saved|Could not save|signed out/i.test(said),
      "signed out, an edit stays in this browser, and nothing says it failed",
    );
    const over = await pageOverflow(page);
    check(over === 0, `signed out, the editor fits its window (${over}px over)`);
    clean(errors, "signed-out demo");
    await context.close();
  }

  // The pointer rests on a word while the type help still loads, and the text under it is deleted.
  if (!given) {
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    const errors = watch(page);
    let arrive;
    const deleted = new Promise((ok) => (arrive = ok));
    let held = 0;
    const hold = async (route) => {
      held++;
      await deleted;
      await route.fallback();
    };
    await page.route(/\/assets\/tsc\.worker-[^/]*\.js/, hold);
    await page.goto(`${base}/app`);
    await openDemo(page);
    const code = page.locator(".cm-content").first();
    await code.click();
    // The small file that asks the worker: held only now, because a build may open the editor with it.
    await page.route(/\/assets\/tsc-(?!core-)[^/]*\.js/, hold);
    await code
      .locator(".cm-line")
      .filter({ hasText: /^\w{4,}/ })
      .first()
      .hover({ position: { x: 20, y: 8 } });
    await page.waitForTimeout(1_000);
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Delete");
    check(held > 0, `the type help still loads while the text goes (${held} files held)`);
    arrive();
    await page.waitForTimeout(1_500);
    clean(errors, "a hover on a word that is gone");
    await context.close();
  }

  // Email sign-up is closed: no form offers it, and the server refuses it when called directly.
  {
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/login?next=%2Fapp`, { waitUntil: "networkidle" });
    await page
      .getByRole("button", { name: "Have an Aperture password? Sign in with email" })
      .click();
    await page.getByPlaceholder("you@studio.dev").waitFor({ timeout: 10_000 });
    check(
      (await page.getByRole("button", { name: /Create account/i }).count()) === 0 &&
        (await page.getByPlaceholder("Name").count()) === 0 &&
        (await page.locator('input[autocomplete="new-password"]').count()) === 0,
      "/login has no email sign-up form",
    );
    check(
      (await page.getByRole("button", { name: "Continue with Google" }).count()) === 1 &&
        (await page.getByRole("button", { name: "Continue with X" }).count()) === 1,
      "/login offers Continue with Google and Continue with X",
    );
    const signUp = await fetch(`${base}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({
        name: "Smoke sign-up",
        email: `smoke-${stamp}-signup@example.com`,
        password: `smoke-${stamp}-password`,
      }),
    });
    const refusal = await signUp.json().catch(() => ({}));
    check(
      signUp.status === 403 && /Google or X/.test(refusal?.message ?? ""),
      `the server refuses a direct email sign-up (${signUp.status})`,
    );
    const signIn = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({
        email: `smoke-${stamp}-signup@example.com`,
        password: `smoke-${stamp}-password`,
      }),
    });
    check(signIn.status === 401, `the refused sign-up made no account (${signIn.status})`);
    clean(errors, "sign-up closed");
    await context.close();
  }

  // Google signs nobody in inside another app, so the page says how to get to a real browser.
  if (!given) {
    const context = await profile(browser, {
      demoHost: true,
      phone: true,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.94",
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
    const page = await context.newPage();
    const errors = watch(page);
    const asked = "/login?next=%2Fcheck&pr=acme%2Fapp%2F7";
    await page.goto(`${base}${asked}&error=access_denied`, { waitUntil: "networkidle" });
    const note = page.getByRole("note");
    await note.waitFor({ timeout: 10_000 }).catch(() => undefined);
    const words = await note.innerText().catch(() => "");
    const wide = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    check(
      /inside X\.[\s\S]*in Safari instead/.test(words) && wide <= 0,
      `/login opened inside another app says what to do (${wide}px too wide)`,
    );
    await page.getByRole("button", { name: "Copy the link" }).click();
    await page.getByRole("button", { name: "Link copied" }).waitFor({ timeout: 5_000 });
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const link = new URL(copied);
    check(
      link.origin === base &&
        link.pathname === "/login" &&
        link.searchParams.get("next") === "/check" &&
        link.searchParams.get("pr") === "acme/app/7" &&
        !link.searchParams.has("error"),
      `the copied link opens the same page in the real browser${copied ? "" : ": nothing copied"}`,
    );
    clean(errors, "sign-in inside another app");
    await context.close();
  }

  // Without an account, a project that another one is opened in place of stays in the browser, and so does
  // that of a closed tab. The Open project menu goes back to each.
  {
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    const errors = watch(page);
    const root = mkdtempSync(join(tmpdir(), "earlier-"));
    const folder = (name, files) => {
      mkdirSync(join(root, name));
      for (const [file, text] of Object.entries(files)) writeFileSync(join(root, name, file), text);
      return join(root, name);
    };
    const first = folder("first-app", { "README.md": "# First\n" });
    const second = folder("second-app", { "README.md": "# Second\n" });
    const code = (tab) => tab.locator(".cm-content").first();
    const reads = (tab, text) =>
      code(tab)
        .getByText(text)
        .first()
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        );
    const type = async (tab, text) => {
      await code(tab).click();
      await tab.keyboard.press("Control+Home");
      await tab.keyboard.type(text);
      await tab.waitForTimeout(500);
    };
    const openMenu = (tab) =>
      tab.getByRole("button", { name: "Open project", exact: true }).click();
    const earlier = (tab, name) =>
      tab.getByRole("menu", { name: "Open project" }).getByRole("menuitem", { name });
    const pick = async (tab, path) =>
      tab.locator("input[webkitdirectory]").setInputFiles(path, { timeout: 15_000 });

    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await pick(page, first);
    await reads(page, "# First");
    await type(page, "typed in the first ");
    await pick(page, second);
    const asks = page.getByRole("dialog", { name: "Replace this project?" });
    const said = await asks
      .getByText("It stays in this browser.")
      .waitFor({ timeout: 15_000 })
      .then(
        () => true,
        () => false,
      );
    await asks.getByRole("button", { name: "Replace it", exact: true }).click();
    check(
      said && (await reads(page, "# Second")),
      "without an account, the person reads that a replaced project stays in this browser",
    );
    await openMenu(page);
    const listed = await earlier(page, "first-app").count();
    await earlier(page, "first-app").click();
    const back = await reads(page, "typed in the first");
    check(listed === 1 && back, "the Open project menu goes back to it as it was");
    await type(page, "and again ");

    // The other one, in a tab of its own that is then closed.
    const tab = await context.newPage();
    const tabErrors = watch(tab);
    await tab.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openMenu(tab);
    await earlier(tab, "second-app").click();
    await reads(tab, "# Second");
    await type(tab, "typed in the second ");
    await tab.close();
    await page.reload({ waitUntil: "networkidle" });
    const own = await reads(page, "and again typed in the first");
    await openMenu(page);
    const rows = await page.getByRole("menuitem", { name: /-app/ }).allInnerTexts();
    await earlier(page, "second-app").click();
    check(
      own && rows.length === 1 && (await reads(page, "typed in the second")),
      `what was typed in a tab that is closed is there too (${rows.join(", ") || "nothing listed"})`,
    );
    rmSync(root, { recursive: true, force: true });
    clean([...errors, ...tabErrors], "going back to an earlier project");
    await context.close();
  }

  // An older password account adds Google from inside, which confirms its address.
  if (broker && unconfirmed) {
    const context = await profile(browser, { demoHost: true, phone: true });
    const page = await context.newPage();
    const errors = watch(page);
    const google = page.getByRole("button", { name: /Google/ });
    broker.person = { ...broker.person, sub: `g-${stamp}`, email: unconfirmed.email };

    // The server makes its password accounts at the first sign-in with one, even a wrong one.
    const wrong = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: base },
      body: JSON.stringify({ email: unconfirmed.email, password: "not the password" }),
    });
    check(wrong.status === 401, `a wrong password signs nobody in (${wrong.status})`);
    await page.goto(`${base}/login`, { waitUntil: "networkidle" });
    await google.click();
    check(
      await waitForText(page, /add Google in Settings, under Plan/, 15_000),
      "Google does not join an unconfirmed password account, and /login says what to do",
    );

    await emailSignIn(page, unconfirmed);
    await page.goto(`${base}/settings?tab=plan`, { waitUntil: "networkidle" });
    const confirm = page.getByRole("button", { name: "Confirm with Google" });
    await confirm.waitFor({ timeout: 15_000 });
    const box = await confirm.boundingBox();
    check(
      box.height >= 44 && (await pageOverflow(page)) === 0,
      "Settings offers to confirm the address, on a phone too",
    );
    broker.person.email = "somebody-else@example.com";
    await confirm.click();
    check(
      await waitForText(page, /That Google account has another address/, 15_000),
      "another Google address is refused, and Settings says why",
    );
    broker.person.email = unconfirmed.email;
    await confirm.click();
    check(
      await waitForText(page, /Your email is confirmed/, 15_000),
      "Google with the same address confirms it",
    );
    await page.goto(`${base}/settings?tab=plan`, { waitUntil: "networkidle" });
    check((await confirm.count()) === 0, "a confirmed account is not asked again");

    // Read the actual browser's session in a separate page in the same context.
    // The editor can still navigate while it hydrates, and Playwright's request
    // context omits Secure cookies on plain HTTP loopback even though Chromium
    // sends them. The separate page keeps the real cookies and demo-host routing.
    const session = async () => {
      const sessionPage = await context.newPage();
      try {
        const response = await sessionPage.goto(`${base}/api/auth/get-session`);
        return response?.ok() ? await response.json() : null;
      } finally {
        await sessionPage.close();
      }
    };
    const original = await session();
    await context.clearCookies();
    await page.goto(`${base}/login`, { waitUntil: "networkidle" });
    let authorizations = 0;
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (url.origin === broker.origin && url.pathname === "/api/auth/oauth2/authorize")
        authorizations += 1;
    });
    await google.click();
    await page.waitForURL(`${base}/app`, { timeout: 30_000 });
    await page.locator("[data-project-start]").waitFor({ timeout: 30_000 });
    const me = await session();
    check(authorizations === 1, `Google starts one authorization (${authorizations})`);
    check(
      !!original?.user?.id &&
        me?.user?.id === original.user.id &&
        me.user.email === unconfirmed.email &&
        me.user.name === unconfirmed.name,
      "from then on Google signs in to the same account",
    );
    clean(errors, "adding Google to a password account");
    await context.close();
  }

  // 2. On the live site's host: sign in, Composer plays a recording, a paid plan is refused, the project is saved.
  {
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    const errors = watch(page);
    check(
      await emailSignIn(page, visitor),
      "an existing password account signs in and opens the editor",
    );
    await page.waitForLoadState("networkidle");
    await openDemo(page);
    await page.getByRole("button", { name: "Fix the off-by-one in listTasks" }).click();
    const build = page.getByRole("button", { name: /Build it/ }).first();
    const planned = await build.waitFor({ timeout: 60_000 }).then(
      () => true,
      () => false,
    );
    check(planned, "Composer posts a plan without a key");
    if (planned) await build.click();
    check(
      await waitForText(page, /\nChanged: src\/store\.ts/, 60_000),
      "Build it stages the recorded fix",
    );
    check(
      /Replay model · recorded runs · no API call · no cost/.test(await bodyText(page)),
      "Composer says it is the replay model and costs nothing",
    );

    // A hand edit, saved to the account.
    await page.locator(".cm-content").first().click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type(`${marker}\n`);
    const saved = await page
      .locator('[title="This project is saved to your account."]', { hasText: /^Saved$/ })
      .waitFor({ timeout: 20_000 })
      .then(
        () => true,
        () => false,
      );
    check(saved, "an edit is saved to the account");
    clean(errors, "signed-in editor");

    // Whether or not the paid plans are on sale (paidPlansForSale), nothing here may open a
    // checkout: CI has no Polar account, so the page must say so and leave the account on Hobby.
    await page.goto(`${base}/pricing`, { waitUntil: "networkidle" });
    // The handler ignores clicks until the session loads, and "Current plan" on Hobby shows once
    // the session and the account both have: clicking any sooner tests the race, not the button.
    await page.getByRole("button", { name: "Current plan" }).first().waitFor({ timeout: 15_000 });
    const closed = page.getByRole("button", { name: "Not sold on this site", disabled: true });
    if ((await closed.count()) === 0) {
      const soon = page.getByRole("button", { name: "Coming soon", disabled: true });
      check((await soon.count()) === 2, "Pro and Team are coming soon on the pricing page");
      check(!/\$[1-9]/.test(await bodyText(page)), "The pricing page names no price to pay");
    } else {
      check(
        (await closed.count()) === 2 &&
          (await page.getByRole("button", { name: /^Get (Pro|Team)$/ }).count()) === 0,
        "without a Polar account the pricing page offers no way to buy Pro or Team",
      );
      // Signed out it is the same, on the front page too, whose plans stay hidden until scrolled to.
      const visitor = await (await profile(browser, { demoHost: true })).newPage();
      for (const path of ["/", "/pricing"]) {
        await visitor.goto(`${base}${path}`, { waitUntil: "networkidle" });
        check(
          (await visitor
            .getByRole("button", {
              name: "Not sold on this site",
              disabled: true,
              includeHidden: true,
            })
            .count()) === 2 &&
            (await visitor
              .getByRole("button", { name: /^Get (Pro|Team)$/, includeHidden: true })
              .count()) === 0,
          `signed out, ${path} offers no way to buy Pro or Team either`,
        );
      }
      await visitor.context().close();
      // When neither the page nor the account could read it, the button is there, and it is the
      // server that refuses. The page is opened from another one: its first load carries the answer.
      // A click before the session has loaded does nothing: press until there is an answer.
      const reads = (url) => url.pathname.startsWith("/_serverFn/");
      await page.route(reads, (route) =>
        // Only the purchase names a plan; the rest is asked for without one.
        /"pro"/.test(route.request().postData() ?? "") ? route.continue() : route.abort(),
      );
      await page.goto(`${base}/security`);
      await page.getByRole("link", { name: "Pricing", exact: true }).first().click();
      const buy = page.getByRole("button", { name: "Get Pro", exact: true });
      let refused = false;
      for (let tries = 0; tries < 10 && !refused; tries += 1) {
        await buy.click();
        refused = await waitForText(
          page,
          /Paid plans are not available on this deployment yet/,
          1_500,
        );
      }
      check(refused, "Get Pro refuses when this deployment has no Polar account");
      await page.unroute(reads);
      // The reads held back here are errors of this test's own making.
      errors.length = 0;
    }
    await page.goto(`${base}/settings?tab=plan`, { waitUntil: "networkidle" });
    check(/Current plan\s+Hobby/.test(await bodyText(page)), "Settings still shows Hobby");
    if (!given) {
      check(
        (
          await page
            .getByRole("navigation", { name: "Settings", exact: true })
            .getByRole("link")
            .allTextContents()
        ).join(",") === "Models,Plan,Limits,Agents,Appearance" &&
          (await page.getByRole("link", { name: "Admin", exact: true }).count()) === 0,
        "an ordinary account has the five Settings links and no Admin entry",
      );
      await page.goto(`${base}/admin`, { waitUntil: "networkidle" });
      check(
        await page.getByRole("heading", { name: "Access denied", exact: true }).isVisible(),
        "an ordinary account is still refused at /admin",
      );
    }
    clean(errors, "plans");

    // Connect an agent: a token made in Settings lets an MCP client check a change.
    await page.goto(`${base}/settings?tab=agents`, { waitUntil: "networkidle" });
    await page.getByPlaceholder("Token name, e.g. Grok Bot").fill("Smoke agent");
    await page.getByRole("button", { name: "Make a token" }).click();
    const token = await page
      .locator("[data-agent-token]")
      .innerText({ timeout: 15_000 })
      .catch(() => "");
    check(/^apt_[A-Za-z0-9_-]{43}$/.test(token), "Settings makes an agent token and shows it once");
    const cursorHref = (await page.locator('[data-install="Cursor"]').getAttribute("href")) ?? "";
    const vscodeHref = (await page.locator('[data-install="VS Code"]').getAttribute("href")) ?? "";
    const cursorConfig = Buffer.from(
      new URL(cursorHref).searchParams.get("config") ?? "",
      "base64",
    ).toString("utf8");
    check(
      cursorHref.startsWith("cursor://") &&
        cursorConfig.includes(`Bearer ${token}`) &&
        vscodeHref.startsWith("vscode:mcp/install?") &&
        decodeURIComponent(vscodeHref).includes(`Bearer ${token}`),
      "Add to Cursor and Add to VS Code carry the new token, by deeplink only",
    );
    const mcp = (body, headers = { authorization: `Bearer ${token}` }) =>
      fetch(`${base}/api/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
        body: JSON.stringify(body),
      });
    const listed = await mcp({ jsonrpc: "2.0", id: 1, method: "tools/list" }).then((r) => r.json());
    check(
      listed.result?.tools?.[0]?.name === "check_change",
      "the MCP server lists check_change for that token",
    );
    const checked = await mcp({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "check_change",
        arguments: {
          files: {
            "src/math.ts":
              "export function add(a: number, b: number): number {\n  return a + b;\n}\n",
            "src/index.ts":
              'import { add } from "./math";\nexport const total: number = add(1, 2);\n',
          },
          changes: {
            "src/math.ts":
              "export function add(a: number, b: number): string {\n  return String(a + b);\n}\n",
          },
        },
      },
    }).then((r) => r.json());
    check(
      checked.result?.structuredContent?.verdict === "red" &&
        /src\/index\.ts: TS2322/.test(checked.result?.content?.[0]?.text ?? ""),
      "check_change flags the caller a change breaks",
    );
    const openList = await mcp({ jsonrpc: "2.0", id: 5, method: "tools/list" }, {}).then((r) =>
      r.json(),
    );
    check(
      openList.result?.tools?.[0]?.name === "check_change",
      "the MCP server lists check_change without a token",
    );
    const cookieOnly = await page.request.post(`${base}/api/mcp`, {
      data: { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "check_change" } },
    });
    check(
      cookieOnly.status() === 401,
      `the MCP server ignores a signed-in browser's cookie (${cookieOnly.status()})`,
    );
    await page.getByRole("button", { name: "Revoke Smoke agent" }).click();
    await page
      .getByText("No tokens yet.")
      .waitFor({ timeout: 10_000 })
      .catch(() => {});
    const revoked = await mcp({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "check_change" },
    });
    check(revoked.status === 401, `a revoked token is refused (${revoked.status})`);
    const revokedSays = (await revoked.json().catch(() => ({})))?.error?.message ?? "";
    check(
      /not valid/.test(revokedSays) &&
        /invalid_token/.test(revoked.headers.get("www-authenticate") ?? ""),
      "the refusal says the token is not valid, not that one is missing",
    );
    clean(errors, "agent tokens");
    await context.close();
  }

  // 3. A second device: sign in and the saved project is there.
  {
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    const errors = watch(page);
    check(await emailSignIn(page, visitor), "Sign in on a second device opens the editor");
    await page.waitForLoadState("networkidle");
    // Which file is open is not saved with the project, so open the edited one.
    await page.getByRole("button", { name: "store.ts", exact: true }).first().click();
    const opened = await page
      .waitForFunction(
        (m) => document.querySelector(".cm-content")?.textContent?.includes(m),
        marker,
        { timeout: 30_000 },
      )
      .then(
        () => true,
        () => false,
      );
    check(opened, "the second device opens the saved edit");
    clean(errors, "second device");
    await context.close();
  }

  // 4. Any other host: Composer needs the visitor's own key, and never spends the server's.
  {
    const context = await profile(browser, { demoHost: false });
    const page = await context.newPage();
    const errors = watch(page);
    check(await emailSignIn(page, other), "a second visitor signs in off the demo host");
    await page.waitForLoadState("networkidle");
    await openDemo(page);
    await page.getByRole("button", { name: "Fix the off-by-one in listTasks" }).click();
    check(
      await waitForText(
        page,
        /Add your Grok key in Settings\. This app does not use a shared key\./,
        30_000,
      ),
      "off the demo host, Composer asks for the visitor's own key instead of using the server's",
    );
    check(
      !/Replay model/.test(await bodyText(page)),
      "off the demo host, Composer does not claim to be the replay model",
    );
    if (!given) {
      await page.locator(".cm-content").first().click();
      await page.keyboard.press("Control+k");
      const words = page.getByPlaceholder("Describe the change for the selected code");
      await words.fill("Say it shorter");
      await words.press("Enter");
      const box = page.locator("form", { has: words });
      check(
        (await words.inputValue({ timeout: 5_000 }).catch(() => "")) === "Say it shorter" &&
          /Add your Grok key in Settings\./.test(await box.innerText().catch(() => "")),
        "Ctrl+K without a key says what is missing, and keeps what was typed",
      );
    }
    clean(errors, "other host");
    await context.close();
  }

  // 4a. On the demo host, a signed-in person's own endpoint answers instead of the recordings.
  if (ownModel) {
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    const errors = watch(page);
    check(await emailSignIn(page, other), "on the demo host, a person without a key signs in");
    check(
      await waitForText(page, /Replay model/, 15_000),
      "without a key of their own, Composer says it is the replay model",
    );
    await page.goto(`${base}/settings?tab=models`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "GPT", exact: true }).click();
    await page
      .locator('input[type="password"]')
      .first()
      .fill(["sk", "smoke".repeat(6)].join("-"));
    await page.getByRole("button", { name: "Save key" }).click();
    check(
      await waitForText(page, /Your GPT ···moke\s[\s\S]{0,80}In use/, 15_000),
      "a first key is used at once, whichever provider it is for",
    );
    await page.getByRole("button", { name: "Custom", exact: true }).click();
    await page.getByLabel("Base URL").fill(`${ownModel.url}/v1`);
    await page.getByLabel("Model", { exact: true }).fill("stand-in");
    await page.getByLabel("API key").fill("smoke-own-key");
    await page.getByRole("button", { name: "Save endpoint" }).click();
    check(
      await waitForText(page, /Composer is using this endpoint/, 15_000),
      "they save an endpoint of their own",
    );
    check(ownModel.calls.length === 0, "until then, nobody's run called it");

    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    check(await waitForText(page, /Custom · stand-in/, 15_000), "the editor names their model");
    check(!/Replay model/.test(await bodyText(page)), "and no longer says it is the replay model");
    const composer = page.locator("textarea").first();
    // Long enough together to fill the window more than once, each with what it used below it.
    for (const time of ["first", "second"]) {
      const said = `Answered by their own model ${stamp}, the ${time} time`;
      const long = Array.from({ length: 30 }, (_, i) => `Line ${i + 1} of the ${time} answer.`);
      ownModel.will(...Array.from({ length: 6 }, () => told(answer([...long, said].join("\n\n")))));
      await composer.fill("What does this project do?");
      await composer.press("Enter");
      check(
        await waitForText(page, new RegExp(said), 30_000),
        `their own model answers Composer, the ${time} time`,
      );
    }
    await page.locator("[data-run-figures]").nth(1).waitFor({ timeout: 10_000 });
    const over = await pageOverflow(page);
    check(over === 0, `with two long answers the editor still fits its window (${over}px over)`);
    check(
      ownModel.calls.length > 0 &&
        ownModel.calls.every((call) => call.key === "Bearer smoke-own-key"),
      "with their own key, and never the server's",
    );
    check(
      /\buntitled\b/.test(await bodyText(page)) &&
        ownModel.calls.every((call) => !call.body.includes("harbor-api")),
      "asked with nothing open, it got a project of its own and not the hidden sample's files",
    );
    // Sent before the page knows whose account this is: taken for a visitor's, it would get a recording.
    await page.route(/_serverFn/, async (route) => {
      await new Promise((done) => setTimeout(done, 1500));
      await route.continue();
    });
    const early = `Asked before the account was read ${stamp}`;
    ownModel.will(answer(early), answer(early));
    await page.goto(`${base}/app`, { waitUntil: "load" });
    const send = page.locator('form:has(textarea) button[type="submit"]').last();
    for (let left = 50; left > 0; left -= 1) {
      await composer.fill("And what would you change?");
      if (await send.isEnabled().catch(() => false)) break;
      await page.waitForTimeout(100);
    }
    await composer.press("Enter");
    check(await waitForText(page, new RegExp(early), 30_000), "one sent too early waits for it");
    clean(errors, "own model on the demo host");
    await context.close();
  }

  // 4b. Sign out takes the person's chats, bot and project with it: the next person on this browser sees none of them.
  {
    const botName = `Smokebot${stamp}`;
    const chatTitle = `Smoke secret chat ${stamp}`;
    const secretValue = `super-secret-smoke-value-${stamp}`;
    const personKeys = ["aperture-my-bot", "aperture-my-chats", "aperture-workspace-v2"];
    const context = await profile(browser, { demoHost: true });
    const page = await context.newPage();
    const errors = watch(page);
    const storedKeys = () =>
      page.evaluate(() => [
        ...Object.keys(localStorage),
        ...Object.keys(sessionStorage).map((key) => `session:${key}`),
      ]);
    // A click as a hand makes it: at the element's box on screen, not element.click(), which
    // fires on an element no pointer can reach (the menu once opened off the screen).
    const clickWithMouse = async (locator, what) => {
      const box = await locator.boundingBox();
      const view = page.viewportSize();
      const inView =
        box !== null &&
        box.x >= 0 &&
        box.y >= 0 &&
        box.x + box.width <= view.width &&
        box.y + box.height <= view.height;
      const x = box ? box.x + box.width / 2 : 0;
      const y = box ? box.y + box.height / 2 : 0;
      const reachable = inView
        ? await locator.evaluate((el, at) => el.contains(document.elementFromPoint(at.x, at.y)), {
            x,
            y,
          })
        : false;
      check(inView && reachable, `${what} is on the screen where a mouse can reach it`);
      await page.mouse.click(x, y);
    };
    const gone = async (where) => {
      const text = await bodyText(page);
      const keys = await storedKeys();
      check(
        await page.getByRole("link", { name: "Sign in", exact: true }).first().isVisible(),
        `${where}: /app shows Sign in`,
      );
      check(
        !text.includes(botName) && !text.includes(chatTitle),
        `${where}: /app shows none of the last person's bot name or chat titles`,
      );
      check(
        (await page.getByRole("button", { name: "store.ts", exact: true }).count()) === 0 &&
          !text.includes(marker),
        `${where}: /app shows none of the last person's project`,
      );
      check(
        !personKeys.some((key) => keys.includes(key)) &&
          !keys.some((key) =>
            /^(aperture-local-owner|aperture-local-vault|aperture-wipe-pending|session:grok-auth)/.test(
              key,
            ),
          ),
        `${where}: the person's storage keys are gone${keys.length ? ` (left: ${keys.join(", ")})` : ""}`,
      );
    };
    const hidden = async (where) => {
      const text = await bodyText(page);
      const keys = await storedKeys();
      check(
        await page.getByRole("link", { name: "Sign in", exact: true }).first().isVisible(),
        `${where}: /app shows Sign in`,
      );
      check(
        !text.includes(botName) && !text.includes(chatTitle),
        `${where}: /app shows none of the last person's bot name or chat titles`,
      );
      check(
        (await page.getByRole("button", { name: "store.ts", exact: true }).count()) === 0 &&
          !text.includes(marker),
        `${where}: /app shows none of the last person's project`,
      );
      check(
        !personKeys.some((key) => keys.includes(key)) &&
          !keys.includes("session:aperture-composer-draft"),
        `${where}: the person's live storage keys are hidden${keys.length ? ` (left: ${keys.join(", ")})` : ""}`,
      );
      check(keys.includes("aperture-local-vault"), `${where}: the work is locked, not destroyed`);
      check(
        !keys.includes("aperture-local-owner"),
        `${where}: what is made now is a visitor's, not theirs`,
      );
    };
    const signInAndFill = async () => {
      // Better Auth caps password sign-ins per address and only resets after a quiet window: the
      // smoke's earlier sign-ins would otherwise make this one flaky.
      await page.waitForTimeout(11_000);
      check(await emailSignIn(page, visitor), "the visitor signs in for the sign-out check");
      await page.waitForLoadState("networkidle");
      check(
        await page
          .getByRole("button", { name: "store.ts", exact: true })
          .first()
          .waitFor({ timeout: 30_000 })
          .then(
            () => true,
            () => false,
          ),
        "the saved project is open before signing out",
      );
      // The bot and chat list a person has made, as this browser keeps them beside the account's.
      const seed = ({ botName, chatTitle }) => {
        localStorage.setItem("aperture-my-bot", JSON.stringify({ name: botName, mascot: "fox" }));
        localStorage.setItem(
          "aperture-my-chats",
          JSON.stringify([
            { id: "0123456789ab", title: chatTitle, updatedAt: new Date().toISOString() },
          ]),
        );
        localStorage.setItem(
          "aperture-standing",
          JSON.stringify([{ id: "smoke-standing", line: `Never delete ${botName} ledger` }]),
        );
        sessionStorage.setItem("aperture-composer-draft", "a half-written secret");
      };
      await page.evaluate(seed, { botName, chatTitle });
      // The account answers on load and rewrites the chat list; seed it again after, as a longer history would be.
      await page.reload({ waitUntil: "networkidle" });
      check(
        (await bodyText(page)).includes(botName),
        "the person's bot is in the sidebar before signing out",
      );
      await page.evaluate(seed, { botName, chatTitle });
      const planted = await page.evaluate((value) => {
        const raw = localStorage.getItem("aperture-workspace-v2");
        if (!raw) return false;
        const workspace = JSON.parse(raw);
        workspace.files = { ...(workspace.files ?? {}), ".env": `SMOKE_SECRET=${value}` };
        localStorage.setItem("aperture-workspace-v2", JSON.stringify(workspace));
        return true;
      }, secretValue);
      check(planted, "a secret file is in the local project before the session ends");
      const keys = await storedKeys();
      check(
        personKeys.every((key) => keys.includes(key)),
        "the person's chats, bot and project are stored before signing out",
      );
    };

    // Sign out with a real mouse click, then reload /app.
    await signInAndFill();
    await clickWithMouse(
      page.getByRole("button", { name: visitor.name }).first(),
      "the account button",
    );
    const out = page.getByRole("button", { name: "Sign out" });
    await out.waitFor({ timeout: 10_000 });
    const asked = page.waitForRequest((r) => /\/api\/auth\/sign-out/.test(r.url()), {
      timeout: 10_000,
    });
    await clickWithMouse(out, "Sign out");
    check(
      await asked.then(
        () => true,
        () => false,
      ),
      "a mouse click on Sign out sends the sign-out request",
    );
    await page.waitForURL(`${base}/`, { timeout: 15_000 }).catch(() => {});
    await page.waitForLoadState("networkidle");
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await gone("after sign-out and a reload");
    check(
      (await page.evaluate(
        async () => (await (await fetch("/api/auth/get-session")).json())?.user ?? null,
      )) === null,
      "after sign-out the server has no session",
    );
    clean(errors, "sign-out");

    // A session that ended without this tab's Sign out (expired, or signed out in another tab)
    // hides the work, and the same account signing back in gets it back. A different account
    // sees none of it.
    await signInAndFill();
    await context.clearCookies();
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await page
      .getByRole("link", { name: "Sign in", exact: true })
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(() => {});
    await hidden("after the session ended another way");
    check(
      !(await page.evaluate(
        (value) => (localStorage.getItem("aperture-local-vault") ?? "").includes(value),
        secretValue,
      )),
      "after the session ended, the lock holds no secret-file content",
    );
    clean(errors, "session ended");

    await page.waitForTimeout(11_000);
    check(
      await emailSignIn(page, visitor),
      "the same account signs back in after the session ended",
    );
    await page.waitForLoadState("networkidle");
    const restoredText = await bodyText(page);
    const restoredKeys = await storedKeys();
    const standing = await page.evaluate(() => localStorage.getItem("aperture-standing") ?? "");
    const draft = await page.evaluate(
      () => sessionStorage.getItem("aperture-composer-draft") ?? "",
    );
    check(restoredText.includes(botName), "signing back in restores the person's bot");
    check(
      standing.includes(`Never delete ${botName} ledger`) && draft === "a half-written secret",
      "signing back in restores standing rules and the Composer draft, which only lived in this browser",
    );
    check(
      (await page.getByRole("button", { name: "store.ts", exact: true }).count()) > 0,
      "signing back in restores the person's project",
    );
    check(
      !(await page.evaluate((value) => {
        const workspace = localStorage.getItem("aperture-workspace-v2") ?? "";
        const vault = localStorage.getItem("aperture-local-vault") ?? "";
        return workspace.includes(value) || vault.includes(value);
      }, secretValue)),
      "signing back in does not restore secret files, which were not locked",
    );
    check(
      personKeys.every((key) => restoredKeys.includes(key)) &&
        !restoredKeys.includes("aperture-local-vault"),
      "signing back in restores the person's storage keys from the lock",
    );
    clean(errors, "session restored");

    await context.clearCookies();
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await page
      .getByRole("link", { name: "Sign in", exact: true })
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(() => {});
    await hidden("after the session ended, before another account signs in");
    await page.waitForTimeout(11_000);
    check(await emailSignIn(page, other), "a different account signs in on the same browser");
    await page.waitForLoadState("networkidle");
    const otherText = await bodyText(page);
    const otherKeys = await storedKeys();
    check(
      !otherText.includes(botName) && !otherText.includes(chatTitle),
      "a different account sees none of the last person's bot name or chat titles",
    );
    check(
      !otherText.includes(marker),
      "a different account sees none of the last person's project",
    );
    check(
      !otherKeys.includes("aperture-local-vault") &&
        !(await page.evaluate(() => localStorage.getItem("aperture-my-bot") ?? "")).includes(
          botName,
        ),
      "a different account does not inherit the last person's locked data",
    );
    clean(errors, "other account");
    await context.close();
  }

  // 5. Reading who is signed in is never rate-limited: a 429 there loads every page signed out.
  {
    const codes = await Promise.all(
      Array.from({ length: 120 }, () =>
        fetch(`${base}/api/auth/get-session`).then((r) => r.status),
      ),
    );
    check(
      !codes.includes(429),
      `120 session reads in a row are all answered${codes.includes(429) ? `, but ${codes.filter((c) => c === 429).length} got 429` : ""}`,
    );
  }

  // 6. Behind Grok's gate every request carries a signed identity: the visitor is in with no click.
  if (gate) {
    const email = `grok-${stamp}@example.com`;
    const token = await gate.token({ sub: `smoke-grok-${stamp}`, email, name: "Grok Smoke" });
    const context = await profile(browser, { demoHost: false });
    await context.route(`${base}/**`, (route) =>
      route.continue({ headers: { ...route.request().headers(), "x-grok-identity": token } }),
    );
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const account = page.getByRole("button", { name: "Grok Smoke" }).first();
    check(
      await account.waitFor({ timeout: 15_000 }).then(
        () => true,
        () => false,
      ),
      "behind Grok's gate, the visitor is signed in with no click",
    );
    // All cookies, matched by host: cookies(url) leaves out Secure ones for a plain http:// URL.
    const host = new URL(base).hostname;
    const names = (await context.cookies())
      .filter((cookie) => cookie.domain === host)
      .map((cookie) => cookie.name);
    check(
      names.some((name) => /session_token$/.test(name)),
      "the session cookie reaches the browser",
    );
    check(names.includes("__Host-grok_gate_session"), "the gate marker reaches the browser");
    const who = await page.evaluate(async () => {
      const res = await fetch("/api/auth/get-session");
      return (await res.json())?.user?.email ?? null;
    });
    check(who === email, `the session is the person the gate named (${who ?? "nobody"})`);
    await account.click();
    const opened = (await account.getAttribute("aria-expanded")) === "true";
    check(
      opened && !(await page.getByRole("button", { name: "Sign out" }).isVisible()),
      "a gate session offers no Sign out, which would only sign straight back in",
    );
    await page.goto(`${base}/settings?tab=appearance`, { waitUntil: "networkidle" });
    const settings = page.getByRole("navigation", { name: "Settings", exact: true });
    const admin = settings.getByRole("link", { name: "Admin", exact: true });
    await admin.waitFor({ timeout: 15_000 });
    check(
      (await settings.getByRole("link").allTextContents()).join(",") ===
        "Models,Plan,Limits,Agents,Appearance,Admin" &&
        (await page.getByRole("link", { name: "Admin", exact: true }).count()) === 1 &&
        (await admin.getAttribute("href")) === "/admin",
      "the verified staff account sees Admin only once, after Appearance in Settings",
    );
    await admin.click();
    await page.waitForURL(/\/admin$/);
    check(
      await page
        .getByRole("heading", { name: "Company console", exact: true })
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        ),
      "the staff Settings link opens the administration console",
    );
    clean(errors, "gate sign-in");
    await context.close();
  }
} catch (error) {
  check(false, error instanceof Error ? error.message : String(error));
} finally {
  await browser.close();
  stopOwnServer(server);
  gate?.server.close();
  broker?.server.close();
  ownModel?.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} smoke check${failures.length === 1 ? "" : "s"} failed.`);
  process.exit(1);
}
console.log("\nAll smoke checks passed.");
