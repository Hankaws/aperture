/**
 * What a browser keeps for somebody whose session ends, and what each of their open tabs shows
 * then. Against a fresh, in-process database, as smoke-projects.mjs: run it after npm run build.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compose, editor, onPreview, profile, signIn, switcher } from "./smoke-projects.mjs";
import { editedDemo, savedDemo, TASK } from "./work-journey.mjs";

const KEPT = "rehearsal.txt";
const MADE = "made-signed-out.txt";

const plan = (page) => page.getByRole("button", { name: "Build it", exact: true });
const file = (page, name) =>
  page.locator(".file-tree").getByRole("button", { name: new RegExp(`^${name}`) });
const openEditor = (page, base) => page.goto(base + "/app", { waitUntil: "networkidle" });

/** The person's project with its conversation, and the file tree as open as they left it. */
async function theirs(page, project) {
  await plan(page).waitFor();
  await file(page, KEPT).waitFor();
  assert.equal(await switcher(page).inputValue(), project);
}

/** The empty start: nothing here says whose browser it was. */
async function nobodys(page) {
  await page.getByRole("button", { name: "Try the demo" }).waitFor();
  assert.equal(await plan(page).count(), 0);
  assert(!(await page.locator("body").innerText()).includes(KEPT));
}

/** "Saved" is said once it is, and Ctrl+S saves at once instead of when the typing has paused. */
async function savedWhenSaid(page) {
  const saved = page.getByTitle("This project is saved to your account.", { exact: true });
  await file(page, KEPT).click();
  await editor(page).click();
  await page.keyboard.type("typed ");
  await page.getByTitle("Your last edits are on their way to your account.").waitFor();
  assert.equal(await saved.count(), 0);
  const sent = page.waitForRequest((request) => request.method() === "POST", { timeout: 1_500 });
  await page.keyboard.press("Control+s");
  assert.match((await sent).postData() ?? "", /typed /);
  await saved.waitFor();
}

/** Two tabs with one project: each saves what was typed in both, and neither calls it another device. */
async function savedFromBoth(first, base) {
  const second = await first.context().newPage();
  await openEditor(second, base);
  const typed = async (page, key, words) => {
    await file(page, KEPT).click();
    await editor(page).click();
    await page.keyboard.press(key);
    await page.keyboard.type(words);
  };
  const saved = (page) =>
    page.getByTitle("This project is saved to your account.", { exact: true }).waitFor();
  await typed(first, "Control+Home", "in the first tab ");
  await editor(second).getByText("in the first tab").waitFor();
  await typed(second, "Control+End", "in the second tab ");
  await editor(first).getByText("in the second tab").waitFor();
  for (const page of [first, second]) await saved(page);
  await typed(first, "Control+End", "and closed ");
  await editor(second).getByText("and closed").waitFor();
  await first.close();
  // Nobody else is left to save it.
  await saved(second);
  const elsewhere = await second.getByText("Saved elsewhere").count();
  assert.equal(elsewhere, 0);
  return second;
}

/**
 * A folder takes the project's place. What was typed a moment before is saved first, and the person
 * reads beforehand who keeps it: the account, or this browser while no save gets through.
 */
async function replacedWithoutLoss(page, project) {
  const folder = mkdtempSync(join(tmpdir(), "another-project-"));
  writeFileSync(join(folder, "ANOTHER.md"), "# Another project\n");
  const asks = page.getByRole("dialog", { name: "Replace this project?" });
  const choose = (name) => asks.getByRole("button", { name, exact: true }).click();
  const typed = async (words) => {
    await file(page, KEPT).click();
    await editor(page).click();
    await page.keyboard.type(words);
    await page.locator("input[webkitdirectory]").setInputFiles(folder);
  };
  try {
    await page.route("**/_serverFn/**", (route) => route.abort("connectionfailed"));
    await typed("cut off ");
    await asks
      .getByText("It stays in this browser. The Open project menu lists the last three.")
      .waitFor();
    await asks.getByRole("button", { name: "Download it", exact: true }).waitFor();
    await choose("Keep this project");
    await page.unroute("**/_serverFn/**");

    await typed("a moment ago ");
    await asks.getByText("It stays in your account.").waitFor();
    await choose("Replace it");
    await file(page, "ANOTHER.md").waitFor();
    assert.equal(await file(page, KEPT).count(), 0);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
  // The new project has to be the account's before it can be left.
  await page.getByTitle("This project is saved to your account.", { exact: true }).waitFor();
  await switcher(page).selectOption(project);
  await file(page, KEPT).click();
  await editor(page).getByText("cut off a moment ago").waitFor();
}

/** What came in place of an answer is said in words a person can use, not in the browser's or a host's. */
async function failsInWords(page) {
  const create = async (answer, words) => {
    await page.route("**/_serverFn/**", answer);
    page.once("dialog", (dialog) => dialog.accept("Never made"));
    await page.getByRole("button", { name: "Create project", exact: true }).first().click();
    await page.getByText(words, { exact: true }).waitFor();
    await page.unroute("**/_serverFn/**");
  };
  await create(
    (route) => route.abort("connectionfailed"),
    "Could not reach Aperture. Check your connection.",
  );
  await create(
    (route) =>
      route.fulfill({ status: 502, contentType: "text/html", body: "<h1>Bad gateway</h1>" }),
    "Aperture's server could not answer (502). Try again in a few minutes.",
  );
}

async function journey(browser, base, [account]) {
  let page = await profile(browser, base);
  await signIn(page, base, account);
  const project = await savedDemo(page);
  await savedWhenSaid(page);
  console.log("An edit reads as saved once it is, and Ctrl+S saves it at once.");
  page = await savedFromBoth(page, base);
  console.log("Two tabs with the project saved what was typed in both.");
  await failsInWords(page);
  console.log("A request without an answer says so in words.");
  await replacedWithoutLoss(page, project);
  console.log("Another project took its place, and nothing typed in it was lost.");
  await compose(page, TASK);
  await plan(page).waitFor();
  const second = await page.context().newPage();
  await openEditor(second, base);
  await theirs(second, project);

  await page.context().clearCookies();
  await openEditor(page, base);
  await page.getByText("You were signed out", { exact: true }).waitFor();
  await nobodys(page);
  await nobodys(second);
  console.log("A session that ran out hid the project in both open tabs.");

  await editedDemo(page, MADE);
  await file(page, MADE).waitFor();
  await openEditor(page, base);
  await file(page, MADE).waitFor();
  await signIn(page, base, account);
  await theirs(page, project);
  await theirs(second, project);
  console.log("Signing in again brought it back to both, with its conversation.");

  // Either tab says so: without a screen, both count as the one in front.
  const said = await Promise.any(
    [page, second].map(async (tab) => {
      await tab.getByText("What you made while signed out is saved.", { exact: true }).waitFor();
      return tab;
    }),
  );
  // Leaving a project asks first: its conversation is only in this browser.
  said.once("dialog", (dialog) => dialog.accept());
  await said.getByRole("button", { name: "Open it", exact: true }).click();
  await file(said, MADE).waitFor();
  assert.notEqual(await switcher(said).inputValue(), project);
  assert.equal(await file(said, KEPT).count(), 0);
  console.log("What was made signed out is a project of its own.");

  await page.getByRole("button", { name: account.name }).first().click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.waitForURL(base + "/");
  await nobodys(second);
  await second.close();
  // Back goes to the editor as the browser kept it, so that page has to notice.
  await page.evaluate(() => void setTimeout(() => history.back()));
  await page.waitForURL(base + "/app");
  await nobodys(page);
  const left = await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]));
  assert(!left.includes(KEPT) && !left.includes(MADE), "Sign out left a project in the browser");
  console.log("Sign out in one tab emptied the browser and the other tab, also after Back.");
}

await onPreview(
  journey,
  { APERTURE_MODEL: "replay" },
  // Playwright turns off what makes Back show a page as it was. People's browsers have it on.
  { ignoreDefaultArgs: ["--disable-back-forward-cache"] },
);
