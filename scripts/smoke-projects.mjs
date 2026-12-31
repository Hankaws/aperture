/**
 * Signed-in project acceptance against a fresh, in-process database.
 * Run after npm run build. Deliberately does not accept an external URL:
 * staging-acceptance.mjs runs the same journey against a marked staging site.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { chromium } from "playwright";
import { submitSignIn } from "./submit-sign-in.mjs";

const NAME = "Same name";
const FILE = "isolation-marker.txt";
const WAIT = 30_000;

export function fixtureAccounts() {
  return ["a", "b"].map((letter) => ({
    name: "Project smoke " + letter,
    email: `projects-${letter}-${randomBytes(12).toString("hex")}@example.com`,
    password: randomBytes(24).toString("hex"),
  }));
}

/** Inherit only the executables' search path, not the operator's secrets or database. */
export function previewEnvironment(port, home, accounts, parent = process.env) {
  assert(Number.isInteger(port) && port > 0 && port <= 65535);
  return {
    PATH: parent.PATH,
    HOME: home,
    TMPDIR: home,
    CI: "true",
    DATABASE_URL: "",
    BETTER_AUTH_URL: `http://127.0.0.1:${port}`,
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    VITE_AUTH_ENABLED: "true",
    // Auth middleware must enforce sessions even though no real OAuth is configured.
    GROK_AUTH_CLIENT_ID: "disposable-smoke",
    GROK_AUTH_CLIENT_SECRET: randomBytes(32).toString("hex"),
    GROK_AUTH_ISSUER: `http://127.0.0.1:${port}`,
    APERTURE_TEST_PASSWORD_ACCOUNTS: JSON.stringify(accounts),
  };
}

export function previewAnnounced(log, port) {
  return stripVTControlCharacters(log).includes(`http://127.0.0.1:${port}/`);
}

export async function localPort() {
  const listener = createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((err) => (err ? reject(err) : resolve())));
  return port;
}

export async function stop(server) {
  if (!server?.pid) return;
  // Kill the preview process group (npm -> wrapper -> Vite), not an unrelated listener.
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch (err) {
    if (err.code !== "ESRCH") throw err;
  }
  if (server.exitCode === null && server.signalCode === null) {
    await Promise.race([new Promise((resolve) => server.once("exit", resolve)), delay(3000)]);
  }
  try {
    process.kill(-server.pid, "SIGKILL");
  } catch (err) {
    if (err.code !== "ESRCH") throw err;
  }
}

export async function waitFor(description, assertion, timeout = WAIT) {
  const until = Date.now() + timeout;
  let last;
  while (Date.now() < until) {
    try {
      await assertion();
      return;
    } catch (error) {
      last = error;
      await delay(200);
    }
  }
  throw new Error(description, { cause: last });
}

export async function profile(browser, base, extra = {}) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    serviceWorkers: "block",
  });
  // No third-party browser requests (including OAuth, billing and remote models).
  await context.route("**/*", (route) => {
    const origin = new URL(route.request().url()).origin;
    if (origin !== base) return route.abort();
    return route.continue({ headers: { ...route.request().headers(), ...extra } });
  });
  const page = await context.newPage();
  page.setDefaultTimeout(WAIT);
  return page;
}

export async function signIn(page, base, account) {
  await page.goto(base + "/login?next=%2Fapp", { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Have an Aperture password? Sign in with email" }).click();
  await page.getByPlaceholder("you@studio.dev").fill(account.email);
  await page.getByPlaceholder("Password").fill(account.password);
  await submitSignIn(page, base);
  await page.waitForURL(/\/app$/, { timeout: WAIT });
}

export const switcher = (page) => page.getByRole("combobox", { name: "Switch project" });
export const mode = (page) => page.getByRole("combobox", { name: "Project autonomy" });
export const editor = (page) => page.locator(".cm-content").first();

/**
 * Sends what is in the Composer. The box takes text before the account has loaded, but Enter
 * does nothing until then: the button beside it says when it will.
 */
export async function sendDraft(page, keys = "Enter") {
  const box = page.getByPlaceholder(/^(Describe the change|Ask about the repo)/);
  await page.locator("form").filter({ has: box }).locator("button[type=submit]:enabled").waitFor();
  await box.press(keys);
}

/** Writes `text` in the Composer and sends it. */
export async function compose(page, text, keys) {
  await page.getByPlaceholder(/^(Describe the change|Ask about the repo)/).fill(text);
  await sendDraft(page, keys);
}

const saved = (page) =>
  page.locator('[title="This project is saved to your account."]', { hasText: /^Saved$/ });

async function showProjectTree(page, { existing = false } = {}) {
  if (existing) {
    // Do not open the demo on a returning device while its saved project is loading.
    await switcher(page).waitFor({ state: "visible" });
    return;
  }
  // A fresh account can open the built-in demo without running a model.
  await waitFor("The editor did not load", async () => {
    assert(
      (await switcher(page).isVisible()) ||
        (await page.getByRole("button", { name: "Try the demo" }).isVisible()),
    );
  });
  if (await page.getByRole("button", { name: "Try the demo" }).isVisible()) {
    await page.getByRole("button", { name: "Try the demo" }).click();
  }
  await switcher(page).waitFor({ state: "visible" });
}

async function projectIds(select) {
  return select
    .locator("option")
    .evaluateAll((options) => options.map((option) => option.value).filter(Boolean));
}

export async function createProject(page, marker) {
  const select = switcher(page);
  const previousIds = await projectIds(select);
  const dialog = page.waitForEvent("dialog");
  const click = page.getByRole("button", { name: "Create project", exact: true }).click();
  const prompt = await Promise.race([
    dialog,
    click.then(() => {
      throw new Error("Create project did not display its name prompt");
    }),
  ]);
  if (prompt.type() !== "prompt" || prompt.message() !== "Name your new project") {
    await prompt.dismiss();
    throw new Error("Unexpected project dialog");
  }
  await prompt.accept(NAME);
  await click;
  let id;
  await waitFor("A new project was not selected", async () => {
    id = await select.inputValue();
    assert(id && !previousIds.includes(id));
    assert((await projectIds(select)).includes(id));
    assert(await select.isEnabled());
  });
  await page.getByRole("button", { name: "New file", exact: true }).click();
  await page.getByPlaceholder("src/lib/new.ts").fill(FILE);
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await editor(page).click();
  await page.keyboard.type(marker);
  await waitFor("New file was not edited", async () => {
    assert.equal(await editor(page).innerText(), marker);
  });
  await saved(page).waitFor({ state: "visible" });
  return id;
}

export async function switchTo(page, id, marker, expectedMode) {
  const select = switcher(page);
  await waitFor("Saved project is missing from the selector", async () => {
    assert((await projectIds(select)).includes(id));
  });
  if ((await select.inputValue()) !== id) await select.selectOption(id);
  await waitFor("Wrong project selected or switch is still busy", async () => {
    assert.equal(await select.inputValue(), id);
    assert(await select.isEnabled());
  });
  // The browser that typed the file marks its row "Unsaved" until Ctrl+S; another does not.
  await page
    .locator(".file-tree")
    .getByRole("button", { name: /^isolation-marker\.txt(?: Unsaved)?$/ })
    .click();
  await waitFor("Saved file did not match the exact project", async () => {
    assert.equal(await editor(page).innerText(), marker);
    assert.equal(await mode(page).inputValue(), expectedMode);
  });
}

export function settings(page) {
  return page.locator('section[aria-labelledby="project-execution-heading"]');
}
const scripts = (section) => section.getByRole("checkbox", { name: /^Run project scripts/ });
const jobs = (section) => section.getByRole("checkbox", { name: /^Background jobs/ });
const projectSelect = (section) => section.getByRole("combobox", { name: "Project", exact: true });
export async function budgetForm(section, expectedId) {
  const id = await projectSelect(section).inputValue();
  assert(id && /^[a-zA-Z0-9_-]+$/.test(id), "Invalid selected project");
  if (expectedId !== undefined) assert.equal(id, expectedId);
  const form = section.locator('form[data-project-budget="' + id + '"]');
  assert.equal(
    await form.count(),
    1,
    "Expected exactly one budget form for the selected project; total scoped forms: " +
      (await section.locator("form[data-project-budget]").count()),
  );
  return form;
}
async function tokens(section, expectedId) {
  const form = await budgetForm(section, expectedId);
  const field = form.getByRole("spinbutton", { name: "Tokens per day", exact: true });
  assert.equal(await field.count(), 1, "Ambiguous daily-token field in selected budget form");
  return field;
}
export const memory = (section) => section.getByRole("region", { name: "Shared project memory" });
export const note = (section, marker) =>
  memory(section).locator("article").filter({ hasText: marker });

/** Replaces a project's notes with these, as a backup that somebody restores. */
export async function restoreNotes(section, list) {
  const backup = {
    format: "aperture.project-memory",
    version: 1,
    sourceRevision: 0,
    notes: list.map((note, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      enabled: true,
      ...note,
    })),
  };
  const notes = memory(section);
  await notes.getByText("Memory backup and restore", { exact: true }).click();
  await notes.getByLabel("Choose backup JSON").setInputFiles({
    name: "backup.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await notes.getByRole("radio", { name: /^Restore entire backup/ }).check();
  await notes.getByRole("checkbox", { name: /^I reviewed the changes/ }).check();
  await notes.getByRole("button", { name: "Restore backup" }).click();
}

export async function openSettings(page, base, id) {
  await page.goto(base + "/settings?tab=agents", { waitUntil: "networkidle" });
  const section = settings(page);
  await section.waitFor({ state: "visible" });
  await pickSettings(section, id);
  return section;
}

export async function pickSettings(section, id) {
  const select = section.getByRole("combobox", { name: "Project", exact: true });
  let retriedList = false;
  await waitFor("Saved project not present in settings", async () => {
    const retry = section.getByRole("button", { name: "Retry loading projects", exact: true });
    if (!retriedList && (await retry.isVisible())) {
      retriedList = true;
      await retry.click();
    }
    const ids = await projectIds(select);
    assert(ids.includes(id), `Expected saved project, found ${ids.length} selectable project(s)`);
  });
  if ((await select.inputValue()) !== id) await select.selectOption(id);
  await waitFor("Project settings did not finish loading", async () => {
    assert.equal(await select.inputValue(), id);
    assert(await scripts(section).isEnabled());
    assert(await jobs(section).isEnabled());
    assert(await (await tokens(section, id)).isEnabled());
    assert(await memory(section).getByLabel("Project note").isEnabled());
  });
}

export async function addNote(section, marker) {
  await memory(section).getByLabel("Project note").fill(marker);
  await memory(section).getByRole("button", { name: "Add note", exact: true }).click();
  await note(section, marker).waitFor({ state: "visible" });
}

async function assertSettings(section, { allow, budget, present, absent, status }) {
  await waitFor("Incorrect project permissions, budget or memory", async () => {
    assert.equal(await scripts(section).isChecked(), allow);
    assert.equal(await jobs(section).isChecked(), allow);
    assert.equal(await (await tokens(section)).inputValue(), budget);
    for (const marker of absent) assert.equal(await note(section, marker).count(), 0);
    if (present) {
      const article = note(section, present);
      assert(await article.isVisible());
      if (status) assert.match(await article.innerText(), new RegExp("Decision · " + status));
    }
  });
}

async function backup(page, section, present, absent) {
  await memory(section).getByText("Memory backup and restore", { exact: true }).click();
  const event = page.waitForEvent("download");
  await memory(section).getByRole("button", { name: "Download memory backup" }).click();
  const download = await event;
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const text = JSON.stringify(parsed);
  assert(text.includes(present), "Backup lost its own project's note");
  for (const foreign of absent) assert(!text.includes(foreign), "Backup exposed another project");
}

/** Signed in, the box also holds the model picker: in a narrow panel it pushed the send button past the edge. */
async function sendButtonFits(page) {
  const before = page.viewportSize();
  const composer = page.getByTestId("agent");
  for (const width of [768, 900, 1000]) {
    await page.setViewportSize({ width, height: before.height });
    await waitFor(`Composer's send button is cut off in a window ${width}px wide`, async () => {
      const box = await composer.locator("textarea").boundingBox();
      const send = await composer.locator('button[type="submit"]').boundingBox();
      const model = await composer.locator("select").boundingBox();
      assert(send.x >= box.x && send.x + send.width <= box.x + box.width);
      assert(model.width >= 60, `the model picker is ${model.width}px wide`);
    });
  }
  await page.setViewportSize(before);
}

/**
 * `headers` reach only the site under test. With `deletion` false the site has no
 * deletion journal, and has to refuse to delete the account. With `existing`, the
 * first account already has a project.
 */
export function deletionRefusal(text) {
  if (text?.includes("Account deletion is temporarily unavailable"))
    return "journal preflight refused";
  if (text?.includes("Another billing operation is pending")) return "billing operation pending";
  if (text?.includes("Could not confirm payment cancellation or finish account deletion"))
    return "billing or purge could not finish";
  if (text?.includes("You are signed out. Sign in again.")) return "session was not accepted";
  if (text?.includes("This account cannot be deleted.")) return "account was not deletable";
  return "unclassified request error";
}

export async function journey(
  browser,
  base,
  [accountA, accountB],
  { headers: extra = {}, deletion = true, existing = false } = {},
) {
  const a = await profile(browser, base, extra);
  await signIn(a, base, accountA);
  await showProjectTree(a, { existing });
  const first = await createProject(a, "first-project-file");
  await mode(a).selectOption("manual");
  await waitFor("Autonomy override was not saved", async () => {
    assert.equal(await mode(a).inputValue(), "manual");
    assert(await mode(a).isEnabled());
  });
  const second = await createProject(a, "second-project-file");
  assert.notEqual(first, second);
  await switchTo(a, first, "first-project-file", "manual");
  await switchTo(a, second, "second-project-file", "inherit");
  console.log("Exact-ID switching between same-name projects passed.");
  await sendButtonFits(a);
  console.log("Composer's send button stays inside its box in a narrow window.");

  const s = await openSettings(a, base, first);
  await scripts(s).uncheck();
  await jobs(s).uncheck();
  await s.getByRole("button", { name: "Save project permissions" }).click();
  await s
    .getByText(/Scripts blocked · Network allowed · MCP allowed · Background jobs blocked/)
    .waitFor();
  await (await tokens(s, first)).fill("12000");
  await (
    await budgetForm(s, first)
  )
    .getByRole("button", { name: "Save budget", exact: true })
    .click();
  await a.getByText("Project budget saved", { exact: true }).waitFor();
  await addNote(s, "first-private-note");
  await note(s, "first-private-note").getByRole("button", { name: "Archive", exact: true }).click();
  await assertSettings(s, {
    allow: false,
    budget: "12000",
    present: "first-private-note",
    absent: [],
    status: "Archived",
  });
  await note(s, "first-private-note").getByRole("button", { name: "Restore", exact: true }).click();
  const firstSettings = {
    allow: false,
    budget: "12000",
    present: "first-private-note",
    absent: ["second-private-note", "other-owner-note"],
    status: "Disabled",
  };
  await assertSettings(s, firstSettings);
  await pickSettings(s, second);
  await assertSettings(s, { allow: true, budget: "", absent: ["first-private-note"] });
  await addNote(s, "second-private-note");
  const secondSettings = {
    allow: true,
    budget: "",
    present: "second-private-note",
    absent: ["first-private-note", "other-owner-note"],
    status: "Enabled",
  };
  await assertSettings(s, secondSettings);
  await backup(a, s, "second-private-note", ["first-private-note", "other-owner-note"]);
  console.log("Permissions, budgets, archive/restore and scoped backup passed.");

  const secondDevice = await profile(browser, base, extra);
  await signIn(secondDevice, base, accountA);
  await showProjectTree(secondDevice, { existing: true });
  await switchTo(secondDevice, first, "first-project-file", "manual");
  await switchTo(secondDevice, second, "second-project-file", "inherit");
  const fresh = await openSettings(secondDevice, base, first);
  await assertSettings(fresh, firstSettings);
  // Capture the real read-only memory request made by selecting the second project.
  // Retain only its same-loopback URL, request body and original disposable session headers.
  const memoryRead = secondDevice.waitForResponse(async (response) => {
    const request = response.request();
    return (
      new URL(request.url()).origin === base &&
      request.method() === "POST" &&
      request.postData()?.includes(second) &&
      response.ok() &&
      (await response.text().catch(() => "")).includes("second-private-note")
    );
  });
  await pickSettings(fresh, second);
  await assertSettings(fresh, secondSettings);
  const request = (await memoryRead).request();
  const originalHeaders = await request.allHeaders();
  const headers = Object.fromEntries(
    ["accept", "content-type", "x-tsr-serverfn", "cookie", "authorization", "origin"]
      .filter((name) => originalHeaders[name] !== undefined)
      .map((name) => [name, originalHeaders[name]]),
  );
  const repeatRead = (as = headers) =>
    fetch(request.url(), {
      method: "POST",
      body: request.postData(),
      headers: { ...as, ...extra },
      redirect: "error",
      signal: AbortSignal.timeout(WAIT),
    });
  const knownRead = await repeatRead();
  assert(
    knownRead.ok && (await knownRead.text()).includes("second-private-note"),
    "Captured read must succeed before deletion",
  );
  console.log("Files, policies, budgets and memory survived a separate signed-in browser profile.");

  const b = await profile(browser, base, extra);
  await signIn(b, base, accountB);
  await showProjectTree(b);
  const other = await createProject(b, "other-owner-file");
  assert(![first, second].includes(other));
  const visible = await projectIds(switcher(b));
  assert(
    !visible.includes(first) && !visible.includes(second),
    "Foreign projects listed in editor",
  );
  const bs = await openSettings(b, base, other);
  const visibleInSettings = await projectIds(
    bs.getByRole("combobox", { name: "Project", exact: true }),
  );
  assert(
    !visibleInSettings.includes(first) && !visibleInSettings.includes(second),
    "Foreign projects listed in settings",
  );
  await assertSettings(bs, {
    allow: true,
    budget: "",
    absent: ["first-private-note", "second-private-note"],
  });
  await addNote(bs, "other-owner-note");
  const otherSettings = {
    allow: true,
    budget: "",
    present: "other-owner-note",
    absent: ["first-private-note", "second-private-note"],
    status: "Enabled",
  };
  await assertSettings(bs, otherSettings);
  await backup(b, bs, "other-owner-note", ["first-private-note", "second-private-note"]);

  // The other owner's own valid session, asking for the first owner's exact project.
  // Not cookies(base): that leaves out secure cookies when the preview is plain http.
  const theirs = (await b.context().cookies()).map(({ name, value }) => `${name}=${value}`);
  const { authorization: _, ...anonymous } = headers;
  const foreign = await repeatRead({ ...anonymous, cookie: theirs.join("; ") });
  const foreignText = await foreign.text();
  assert(!foreignText.includes("second-private-note"), "Another owner read a private note");
  assert(
    foreign.status !== 401 && !/Unauthorized/i.test(foreignText),
    `The other owner's session was not accepted (${foreign.status}), so this proved nothing: ${foreignText.slice(0, 200)}`,
  );
  console.log("Another signed-in owner could not read the project by its ID.");

  // Destructive ONLY against accountA, generated by this process in the loopback preview.
  await a.goto(base + "/settings?tab=plan", { waitUntil: "networkidle" });
  await a.getByLabel("Type delete to confirm").fill("delete");
  await a.getByRole("button", { name: "Delete account", exact: true }).click();
  if (!deletion) {
    await a.getByText("Account deletion is temporarily unavailable").waitFor();
    const kept = await repeatRead();
    assert(
      kept.ok && (await kept.text()).includes("second-private-note"),
      "A refused deletion must leave the account as it was",
    );
    await assertSettings(await openSettings(b, base, other), otherSettings);
    console.log("Without a deletion journal, the account was refused deletion and kept whole.");
    return;
  }
  // A refused deletion shows an error toast and stays in Settings. Race the
  // actual outcome, rather than turning a known refusal into a navigation
  // timeout. Never print arbitrary toast text: a server/host error may include
  // confidential details.
  const outcome = await Promise.any([
    a.waitForURL(base + "/", { timeout: WAIT }).then(() => "deleted"),
    a
      .locator('[data-sonner-toast][data-type="error"]')
      .last()
      .waitFor({ timeout: WAIT })
      .then(async () => {
        const text = await a
          .locator('[data-sonner-toast][data-type="error"]')
          .last()
          .textContent({ timeout: 1000 })
          .catch(() => null);
        return deletionRefusal(text);
      }),
  ]).catch(() => "no deletion outcome observed");
  assert.equal(outcome, "deleted", `Account deletion did not complete: ${outcome}.`);
  const signInAgain = () =>
    fetch(base + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { ...extra, "content-type": "application/json", origin: base },
      body: JSON.stringify({ email: accountA.email, password: accountA.password }),
      redirect: "error",
    });
  let refusal = await signInAgain();
  // A fast run reaches the sign-in rate limit here. That refusal says nothing
  // about the credentials, so wait it out once and ask again.
  if (refusal.status === 429) {
    const seconds = Number(refusal.headers.get("x-retry-after"));
    assert(seconds > 0 && seconds <= 60, "Rate limit without a usable retry time");
    await delay((seconds + 1) * 1000);
    refusal = await signInAgain();
  }
  assert.equal(refusal.status, 401, "Deleted credentials must not sign in again");
  // Replay the previously successful read with the exact old session, not an empty cookie.
  // This cannot succeed merely because the UI is loading or its selection disappeared.
  const revoked = await repeatRead();
  const revokedText = await revoked.text();
  assert(
    !revokedText.includes("second-private-note"),
    "Deleted account's old session exposed memory",
  );
  assert(
    revoked.status === 401 || /Unauthorized/i.test(revokedText),
    "Expected an explicit unauthorized result for the old session",
  );
  const surviving = await openSettings(b, base, other);
  await assertSettings(surviving, otherSettings);
  await b.goto(base + "/app", { waitUntil: "networkidle" });
  await showProjectTree(b, { existing: true });
  await switchTo(b, other, "other-owner-file", "inherit");
  console.log("Account deletion revoked the disposable account without damaging the other owner.");
}

/**
 * Serves the build on loopback with a fresh database, and gives `run` a browser, the address and
 * two accounts. `extra` adds to the server's settings, `launch` to the browser's.
 */
export async function onPreview(run, extra = {}, launch = {}) {
  assert.equal(process.argv.length, 2, "This smoke only starts its own loopback preview");
  // Vite can load dotenv files from the checkout. Fail closed rather than testing on ambiguous config.
  for (const name of [".env", ".env.local", ".env.production", ".env.production.local"])
    assert(
      !existsSync(name),
      "Remove local dotenv configuration before running disposable acceptance",
    );
  const home = await mkdtemp(join(tmpdir(), "aperture-project-smoke-"));
  const accounts = fixtureAccounts();
  let browser;
  let server;
  let log = "";
  try {
    const port = await localPort();
    const base = `http://127.0.0.1:${port}`;
    server = spawn(
      "npm",
      ["run", "preview", "--", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
      {
        env: { ...previewEnvironment(port, home, accounts), ...extra },
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      },
    );
    let launchError;
    server.on("error", (err) => {
      launchError = err;
    });
    for (const stream of [server.stdout, server.stderr])
      stream.on("data", (chunk) => {
        log = (log + chunk).slice(-20000);
      });
    await waitFor(
      "The fresh local preview did not become ready",
      async () => {
        assert(!launchError && server.exitCode === null && server.signalCode === null);
        // The wrapper/Vite must announce our selected port before any fixture login.
        assert(previewAnnounced(log, port));
        const response = await fetch(base + "/", {
          signal: AbortSignal.timeout(3000),
          redirect: "error",
        });
        assert(response.ok);
      },
      60_000,
    );
    browser = await chromium.launch({
      headless: true,
      ...launch,
      ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
    });
    await run(browser, base, accounts);
  } catch (error) {
    console.error("Disposable preview log:", log);
    throw error;
  } finally {
    try {
      await browser?.close();
    } finally {
      try {
        await stop(server);
      } finally {
        await rm(home, { recursive: true, force: true });
      }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await onPreview(journey);
  console.log("Signed-in multi-project acceptance passed.");
}
