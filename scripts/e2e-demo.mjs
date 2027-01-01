#!/usr/bin/env node
/**
 * End to end: the replay demo as a new visitor runs it, against a running
 * build (`APERTURE_MODEL=replay VITE_AUTH_ENABLED=false`).
 *
 *   node scripts/e2e-demo.mjs http://127.0.0.1:8095
 *
 * Unit tests have passed over bugs only a real browser shows (a recap that
 * named finished steps as left, a landing page that downloaded the whole
 * editor), so CI runs this too. Set PW_CHROMIUM to use a browser binary that
 * is already installed.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { pageOverflow, testBrowserOptions } from "./test-browser.mjs";

/** axe-core, injected into each page for the contrast step (9). */
const AXE_SOURCE = readFileSync(
  createRequire(import.meta.url).resolve("axe-core/axe.min.js"),
  "utf8",
);

const base = (process.argv[2] ?? "http://127.0.0.1:8080").replace(/\/$/, "");
/** The landing page must not download the editor: about 540 KB today, the editor alone is over 800. */
const LANDING_JS_BUDGET_KB = 800;
const failures = [];

function check(ok, what) {
  console.log(`${ok ? "✓" : "✗"} ${what}`);
  if (!ok) failures.push(what);
}

/** Uncaught errors and console errors, minus resources a sandboxed preview cannot load. */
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

async function bodyText(page) {
  return page.locator("body").innerText();
}

/** The empty start is not the demo. Tests that drive harbor-api step into it first. */
async function openDemo(page) {
  const start = page.locator("[data-project-start]");
  const code = page.locator(".cm-content").first();
  await Promise.race([
    start.waitFor({ state: "visible", timeout: 15_000 }),
    code.waitFor({ state: "visible", timeout: 15_000 }),
  ]).catch(() => {});
  if (await start.isVisible().catch(() => false)) {
    await page.getByRole("button", { name: "Try the demo" }).click();
    await start.waitFor({ state: "hidden", timeout: 10_000 });
  }
}

async function waitForText(page, pattern, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (pattern.test(await bodyText(page))) return true;
    await page.waitForTimeout(500);
  }
  return false;
}

/** Waits until what the page put off to its next frame is done. */
async function nextFrame(page) {
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(done)));
}

/**
 * Waits until `ready()` holds, up to `ms`, and says whether it did. For waiting on the thing
 * itself (a dialog gone, a scroll moved) instead of a fixed pause that a slow runner outlasts.
 */
async function eventually(page, ready, ms = 3_000) {
  const until = Date.now() + ms;
  for (;;) {
    if (await ready()) return true;
    if (Date.now() >= until) return false;
    await page.waitForTimeout(50);
  }
}

/** How often the project is saved in a second and a half in which nobody does anything. */
const idleSaves = (page) =>
  page.evaluate(async (key) => {
    let count = 0;
    for (let i = 0, last = localStorage.getItem(key); i < 60; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      const now = localStorage.getItem(key);
      if (now !== last) count += 1;
      last = now;
    }
    return count;
  }, "aperture-workspace-v2");

const browser = await chromium.launch(testBrowserOptions());
try {
  // 1. The landing page: renders, stays small, and is clean.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = watch(page);
    let jsBytes = 0;
    page.on("response", async (res) => {
      if (res.url().endsWith(".js"))
        jsBytes += (await res.body().catch(() => Buffer.alloc(0))).length;
    });
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    check(
      /Open-source, deterministic checks for AI-written pull requests—no LLM guessing[.] See exact failures, and what still needs human review[.]/.test(
        await bodyText(page),
      ),
      "landing page renders",
    );
    const kb = Math.round(jsBytes / 1024);
    check(
      kb < LANDING_JS_BUDGET_KB,
      `landing page JavaScript is ${kb} KB (budget ${LANDING_JS_BUDGET_KB} KB)`,
    );
    check(
      errors.length === 0,
      `landing page console is clean${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await page.close();
  }

  // 2. The editor: plan, build, an honest recap, checks, Apply and Revert.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    await page.getByRole("button", { name: "Fix the off-by-one in listTasks" }).click();
    const build = page.getByRole("button", { name: /Build it/ }).first();
    await build.waitFor({ timeout: 60_000 });
    check(true, "Composer posts a plan and offers Build it");
    // The plan can be edited before Build it.
    const steps = page.locator('ol[aria-label="Plan steps"] li');
    const before = await steps.count();
    await page.getByRole("button", { name: /^Edit step 1:/ }).click();
    await page.getByRole("textbox", { name: "Step 1" }).fill("Read src/store.ts first");
    await page.getByRole("textbox", { name: "Step 1" }).press("Enter");
    await page.getByRole("button", { name: "Add a step" }).click();
    await page.getByRole("textbox", { name: "New step" }).fill("Say what changed");
    await page.getByRole("textbox", { name: "New step" }).press("Enter");
    const edited = await steps.allInnerTexts();
    check(
      edited.length === before + 1 &&
        /Read src\/store\.ts first/.test(edited[0] ?? "") &&
        /Say what changed/.test(edited.at(-1) ?? ""),
      "the plan can be reworded and added to before Build it",
    );
    await build.click();
    check(
      await waitForText(page, /\nChanged: src\/store\.ts/, 60_000),
      "Build it stages the fix and recaps it",
    );
    const recap = await bodyText(page);
    check(
      /Left: nothing on the plan\./.test(recap),
      "the recap does not list finished steps as left",
    );
    check(
      !/Elsewhere: [^\n]*\.md/.test(recap),
      "the recap does not count docs as code that still references the change",
    );
    // The agent's steps are sentences, with no tool names and no millisecond counts. Found by
    // their label, not a spacing class, so restyling the list does not lose them.
    const stepLines = await page.evaluate(() =>
      [...document.querySelectorAll('ul[aria-label="Agent steps"] li')].map(
        (li) => li.textContent ?? "",
      ),
    );
    check(
      stepLines.some((line) => /^Read src\/store\.ts$/.test(line)) &&
        !stepLines.some((line) => /\d+ms|read_file|propose_edit|set_plan/.test(line)),
      `the agent's steps read as sentences (${stepLines.slice(0, 3).join(" | ")})`,
    );
    // The agent board shows the run, staged for review.
    await page.keyboard.press("Control+Shift+B");
    const review = await page
      .locator('[role="dialog"] section[aria-label="Review"] li')
      .allInnerTexts();
    check(
      review.length === 1 && /Fix the off-by-one in listTasks/.test(review[0] ?? ""),
      "the agent board shows the run in Review",
    );
    await page.keyboard.press("Escape");
    // Your bot over the editor (Ctrl+J): it sees the open file, and Escape puts it away.
    await page.keyboard.press("Control+j");
    const summoned = page.getByRole("dialog", { name: /over this page/ });
    await summoned.waitFor({ state: "visible", timeout: 5000 }).catch(() => {});
    check(
      /Sees \S+\.ts/.test(await summoned.innerText().catch(() => "")),
      "Ctrl+J brings your bot over the editor, seeing the open file",
    );
    await page.keyboard.press("Escape");
    check(!(await summoned.isVisible()), "Escape puts your bot away");
    // Pressed at once, before its box has focus, Escape still reaches the bot and not the code.
    await page.locator(".cm-content").first().click();
    await page.keyboard.press("Control+j");
    await page.keyboard.press("Escape");
    check(
      await eventually(page, async () => !(await summoned.isVisible())),
      "Escape straight after Ctrl+J puts your bot away too",
    );
    check(
      await waitForText(page, /Already failing before this change/, 30_000),
      "Tests runs in the browser and marks the other known bugs as already failing",
    );
    // Types is real tsc, run in a worker on the staged change.
    const types = page.locator('[data-check="types"]');
    await page
      .waitForFunction(
        () =>
          document.querySelector('[data-check="types"]')?.getAttribute("data-status") !== "running",
        null,
        {
          timeout: 90_000,
        },
      )
      .catch(() => {});
    // The row is named by its own words, with the status said after the label: what a screen reader reads.
    const typesLabel = (await types.evaluate((el) => el.textContent ?? ""))
      .replace(/\s+/g, " ")
      .trim();
    check(
      /Types: passed\. tsc found no errors in \d+ files? this change touches/.test(typesLabel),
      `Types runs real tsc on the change (${typesLabel.slice(0, 90)})`,
    );
    // The demo's stage hook (.aperture/hooks.json) is one more check, and its rule for src/store.ts was followed.
    await page
      .waitForFunction(
        () =>
          document
            .querySelector('[data-check="hook:0:check:store"]')
            ?.getAttribute("data-status") !== "running",
        null,
        {
          timeout: 30_000,
        },
      )
      .catch(() => {});
    const hookStatus = await page
      .locator('[data-check="hook:0:check:store"]')
      .getAttribute("data-status")
      .catch(() => null);
    check(hookStatus === "pass", `the stage hook runs as a check on the change (${hookStatus})`);
    check(
      (await page.getByRole("button", { name: "store.md" }).count()) > 0 &&
        /Followed rule/.test(await bodyText(page)),
      "the rule for src/store.ts is given to the agent and listed on the message",
    );
    // The verdict first, and one Apply. The empty Composer's button is that Apply;
    // the copy beside the diff steps aside while it is showing.
    check(
      /Safe to apply: (all \d+ checks passed|the 1 check passed|nothing new fails \(\d+ passed, \d+ already failing\))/.test(
        await bodyText(page),
      ),
      "the result opens with a verdict: Safe to apply, without counting an already-failing check against the change",
    );
    const applyButtons = await page
      .getByRole("button", {
        name: /^(Apply \d+ files?|Keep this copy|Apply now|Apply all|Apply)$/,
      })
      .all();
    let visibleApply = 0;
    for (const button of applyButtons) if (await button.isVisible()) visibleApply += 1;
    check(visibleApply === 1, `one Apply on screen, not three (${visibleApply})`);
    const over = await pageOverflow(page);
    check(over === 0, `with a change waiting the editor fits its window (${over}px over)`);
    check(
      /Already failing before this change: [^\n]{80,}/.test(
        await page.locator('[data-check="tests"]').innerText(),
      ),
      "the amber explanation is shown in full on its row, not cut to one line",
    );
    await page
      .getByRole("button", { name: /^(Apply \d+ files?|Keep this copy|Apply anyway|Apply)$/ })
      .first()
      .click();
    const revert = page.getByRole("button", { name: "Revert" }).first();
    await revert.waitFor({ timeout: 15_000 });
    await revert.click();
    check(
      await waitForText(page, /Reverted “/, 10_000),
      "Apply, then Revert, puts the change back",
    );
    // Save hooks: Ctrl+S on src/store.ts runs the demo's hook, and the status bar says how it went.
    await page.keyboard.press("Control+s");
    check(
      await waitForText(page, /hooks passed/, 20_000),
      "Ctrl+S runs the save hook and the status bar shows it passed",
    );
    check(errors.length === 0, `editor console is clean${errors.length ? `: ${errors[0]}` : ""}`);
    await page.close();
  }

  // 3. A check failure gets a dot in the margin, and F7 goes to it.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    await page.locator(".cm-content").first().click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type("\nconst broken: string = 1;\n");
    await page
      .locator(".cm-aperture-check-dot")
      .first()
      .waitFor({ timeout: 10_000 })
      .catch(() => {});
    const title = await page
      .locator(".cm-aperture-check-dot")
      .first()
      .getAttribute("title")
      .catch(() => null);
    check(
      /not assignable to string/.test(title ?? ""),
      "a type error gets a dot in the margin that names it",
    );
    await page.keyboard.press("Control+Home");
    await page.keyboard.press("F7");
    const active = await page
      .locator(".cm-activeLine")
      .first()
      .innerText()
      .catch(() => "");
    check(/const broken/.test(active), "F7 jumps to the marked line");
    check(
      errors.length === 0,
      `margin check console is clean${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await page.close();
  }

  // 4. A background run: it works on its own copy while you edit, is checked, waits on the board, and opens onto your newer file.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    await page.locator("textarea").last().fill("Fix the off-by-one in listTasks");
    await page.locator("textarea").last().press("Control+Shift+Enter");
    const tray = page.locator('[aria-label="Background runs"]');
    check(
      await tray
        .getByText(/working in the background/)
        .isVisible()
        .catch(() => false),
      "a background run starts without taking over Composer",
    );
    await page.locator(".cm-content").first().click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.type("// a hand edit while the run works\n");
    const ready = await page
      .waitForFunction(
        () =>
          /ready to review/.test(
            document.querySelector('[aria-label="Background runs"]')?.textContent ?? "",
          ),
        null,
        {
          timeout: 90_000,
        },
      )
      .then(
        () => true,
        () => false,
      );
    check(
      ready && /Checks clear/.test(await tray.innerText()),
      "the run is checked in the background and waits for review",
    );
    await page.keyboard.press("Control+Shift+B");
    check(
      (await page.locator('section[aria-label="Review"] [data-background-run]').count()) === 1,
      "the agent board shows the background run in Review",
    );
    await page
      .locator('section[aria-label="Review"] [data-background-run]')
      .getByRole("button", { name: "Open" })
      .click();
    check(
      await waitForText(page, /Carried onto your newer src\/store\.ts/, 10_000),
      "opening carries the change onto the file you edited meanwhile",
    );
    const staged = await page.locator(".cm-content").first().innerText();
    check(
      /a hand edit while the run works/.test(staged) &&
        /tasks\.slice\(start, start \+ pageSize\)/.test(staged),
      "the staged file keeps both your edit and the run's fix",
    );

    // A second one, whose own line you change while it works: it opens too, and asks whose line to keep.
    await page.getByRole("button", { name: "Reject src/store.ts" }).click();
    await page.locator("textarea").last().fill("Fix the off-by-one in listTasks");
    await page.locator("textarea").last().press("Control+Shift+Enter");
    await page
      .locator(".cm-line", { hasText: "tasks.slice(start + 1, start + pageSize + 1)" })
      .click();
    await page.keyboard.press("End");
    await page.keyboard.insertText(" // mine");
    await tray.getByRole("button", { name: "Open", exact: true }).click({ timeout: 90_000 });
    const choice = page.locator('[aria-label="Lines to choose"]');
    check(
      await choice
        .getByText(/store\.ts also changed at lines? \d+/)
        .waitFor({ timeout: 10_000 })
        .then(
          () => true,
          () => false,
        ),
      "a run whose line you changed meanwhile opens, and asks which of the two to keep",
    );
    const bar = page.locator("[data-verdict-bar]");
    await bar.getByText(/Yours were not checked yet/).waitFor({ timeout: 90_000 });
    check(
      /Choose which lines to keep/.test(await bar.innerText()) &&
        !(await page.locator("body").innerText()).includes("Safe to apply"),
      "until you pick, nothing says the change is safe: only the run's line was checked",
    );
    await choice.getByRole("button", { name: "Use the change" }).click();
    await waitForText(page, /Safe to apply/, 90_000);
    await page
      .getByRole("button", { name: /^(Apply \d+ files?|Apply)$/ })
      .first()
      .click();
    check(
      await eventually(page, async () => {
        const now = (await page.locator(".cm-line").allInnerTexts()).join("\n");
        return (
          /tasks\.slice\(start, start \+ pageSize\)/.test(now) &&
          /a hand edit while the run works/.test(now) &&
          !now.includes("// mine")
        );
      }),
      "with the run's line picked, Apply writes that line and keeps your other edit",
    );
    check(
      errors.length === 0,
      `background run console is clean${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await page.close();
  }

  // 5. A phone: the editor fits the screen.
  {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    check(overflow <= 0, `phone layout has no sideways scroll (${overflow}px)`);
    // A first visit is Composer, not the sample project. The demo button is what they can tap.
    const seen = await page.getByRole("button", { name: "Try the demo" }).evaluate((el) => {
      const box = el.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return Boolean(hit && (hit === el || el.contains(hit) || hit.contains(el)));
    });
    check(seen, "on a phone's first visit Composer is on screen");
    await openDemo(page);
    // After the demo, the suggestions come before the guide: above them, it pushed them out of sight.
    const tasks = page.getByRole("list", { name: "Suggested tasks" });
    await tasks.waitFor({ state: "visible" });
    const targets = await tasks.evaluate(async (list) => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      return Array.from(list.querySelectorAll("button"), (button) => {
        const box = button.getBoundingClientRect();
        const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
        return {
          height: box.height,
          inView: box.left >= 0 && box.right <= window.innerWidth && button.contains(hit),
          overflow: button.scrollWidth - button.clientWidth,
        };
      });
    });
    check(
      targets.length === 3 && targets.every((t) => t.height >= 44 && t.inView && t.overflow <= 0),
      `all three demo tasks are visible and at least 44px tall on a phone: ${JSON.stringify(targets)}`,
    );
    // A red result overflows the capped check strip: the strip says what is below and scrolls to it.
    await page.getByText("Make listTasks return a number", { exact: true }).first().click();
    const build = page.locator("button:visible", { hasText: /^Build it$/ });
    await build.first().waitFor({ timeout: 60_000 });
    await build.last().click();
    const settled = Date.now() + 90_000;
    while (Date.now() < settled) {
      const statuses = await page
        .locator("[data-check]")
        .evaluateAll((rows) => rows.map((row) => row.dataset.status));
      if (statuses.length && !statuses.includes("running") && statuses.includes("fail")) break;
      await page.waitForTimeout(200);
    }
    const hint = page.locator("[data-more-below] button");
    const said = (await hint.isVisible()) ? await hint.innerText() : "";
    check(
      /more checks? below|files? below|More below/.test(said),
      `on a phone the capped check strip says what is below its edge (${said || "no hint"})`,
    );
    const over = await pageOverflow(page);
    check(over === 0, `on a phone the editor fits its window too (${over}px over)`);
    const stripTop = () =>
      page.evaluate(
        () =>
          document.querySelector("[data-strip-file]")?.closest("ul")?.parentElement?.scrollTop ??
          -1,
      );
    if (said) {
      const before = await stripTop();
      for (let tap = 0; tap < 5 && (await hint.isVisible()); tap += 1) {
        const from = await stripTop();
        await hint.click();
        // The strip scrolls smoothly: wait for it to move and come to rest, or for the hint to go.
        await eventually(
          page,
          async () => (await stripTop()) !== from || !(await hint.isVisible()),
        );
        let last = -2;
        await eventually(page, async () => {
          const now = await stripTop();
          const still = now === last;
          last = now;
          return still;
        });
      }
      const after = await stripTop();
      check(
        after > before && !(await hint.isVisible()),
        `tapping it scrolls the strip to its end, and the hint goes (${before} → ${after})`,
      );
    }
    check(errors.length === 0, `phone console is clean${errors.length ? `: ${errors[0]}` : ""}`);
    await page.close();
  }

  // 5b. A short phone: Composer's controls fit, and a red result still leaves room for the code.
  {
    const page = await browser.newPage({
      viewport: { width: 360, height: 640 },
      isMobile: true,
      hasTouch: true,
    });
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const targets = await page.evaluate(() => {
      const add = document.querySelector('button[aria-label="Add context, files and more"]');
      const form = add?.closest("form");
      return [
        add,
        form?.querySelector('button[aria-label^="Mode:"]'),
        form?.querySelector("select"),
        form?.querySelector("button[type=submit]"),
      ].map((el) => {
        const rect = el?.getBoundingClientRect();
        return rect ? Math.min(rect.width, rect.height) : 0;
      });
    });
    check(
      targets.every((size) => size >= 44),
      `on a phone Add, Mode, Model and Send have 44px touch targets (${targets.join(", ")})`,
    );
    // Keep the open menu anchored when the available width changes in either direction.
    await page.getByRole("button", { name: "Add context, files and more" }).tap();
    const menu = page.locator('[data-menu="add"]');
    await menu.waitFor();
    for (const width of [320, 390, 360]) {
      await page.setViewportSize({ width, height: 640 });
      check(
        await eventually(page, () =>
          menu.evaluate((el) => {
            const panel = el.closest(".ide-stack").getBoundingClientRect();
            const rect = el.getBoundingClientRect();
            return (
              rect.left >= panel.left + 7 &&
              rect.right <= panel.right - 7 &&
              rect.width >= Math.min(320, window.innerWidth - 32, panel.width - 16) - 1
            );
          }),
        ),
        `the open Add menu fits after resizing to ${width}px`,
      );
    }
    await page.keyboard.press("Escape");
    await menu.waitFor({ state: "hidden" });
    // Tap outside the visible close icon, inside its larger touch target.
    const buffer = await page.screenshot({ clip: { x: 0, y: 0, width: 16, height: 16 } });
    await page
      .getByLabel("Files or screenshots to attach")
      .setInputFiles(
        ["first.png", "second.png"].map((name) => ({ name, mimeType: "image/png", buffer })),
      );
    const tray = page.getByRole("list", { name: "Images to send" });
    const first = tray.getByRole("button", { name: "Remove first.png" });
    const second = tray.getByRole("button", { name: "Remove second.png" });
    await second.waitFor();
    const target = await second.boundingBox();
    check(
      target && target.width >= 44 && target.height >= 44,
      "on a phone each attached image has a 44px removal target",
    );
    await second.tap({ position: { x: 4, y: 38 } });
    await second.waitFor({ state: "detached" });
    check(await first.isVisible(), "removing the second image keeps the first attachment");
    // Hold one decode open while the person removes an earlier photo and
    // picks another. Use the real browser decoder as soon as it is released.
    const pauseNextPhoto = () =>
      page.evaluate(() => {
        const decode = window.createImageBitmap;
        window.createImageBitmap = async (...args) => {
          window.createImageBitmap = decode;
          await new Promise((resolve) =>
            window.addEventListener("resume-photo", resolve, { once: true }),
          );
          return decode.apply(window, args);
        };
      });
    const attach = (name) =>
      page.getByLabel("Files or screenshots to attach").setInputFiles({
        name,
        mimeType: "image/png",
        buffer,
      });
    await pauseNextPhoto();
    await attach("slow.png");
    await tray.getByLabel("Preparing image").waitFor();
    await first.tap();
    await first.waitFor({ state: "detached" });
    await attach("last.png");
    await page.evaluate(() => window.dispatchEvent(new Event("resume-photo")));
    const slow = tray.getByRole("button", { name: "Remove slow.png" });
    const last = tray.getByRole("button", { name: "Remove last.png" });
    await slow.waitFor();
    await last.waitFor();
    check(
      (await tray
        .getByRole("button")
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getAttribute("aria-label")).join(","),
        )) === "Remove slow.png,Remove last.png",
      "overlapping image picks stay in order and a removed image stays out",
    );
    await last.tap();

    // A cancelled batch must not hold up a new pick or reappear after it finishes.
    const draftBox = page.getByPlaceholder(/^Describe the change/);
    await draftBox.fill("Check the screenshot");
    await pauseNextPhoto();
    await attach("cancelled.png");
    const cancelImages = tray.getByRole("button", { name: "Cancel pending images" });
    await cancelImages.waitFor();
    await attach("queued.png");
    await cancelImages.tap();
    await cancelImages.waitFor({ state: "detached" });
    check(
      (await slow.isVisible()) && (await draftBox.inputValue()) === "Check the screenshot",
      "cancelling pending images keeps the prepared photo and draft",
    );
    await attach("replacement.png");
    const replacement = tray.getByRole("button", { name: "Remove replacement.png" });
    await replacement.waitFor();
    await page.evaluate(() => window.dispatchEvent(new Event("resume-photo")));
    await replacement.tap();
    await slow.tap();
    await draftBox.fill("");
    await tray.waitFor({ state: "detached" });
    // The bot shares image preparation, but it also keeps text files in the draft.
    await page.keyboard.press("Control+j");
    const bot = page.getByRole("dialog", { name: /over this page/ });
    const botDraft = bot.getByRole("textbox", { name: /^Message to / });
    // An open menu needs to refit both when the available height shrinks and when it returns.
    const addFiles = bot.getByRole("button", { name: "Add files and more", exact: true });
    const addMenu = bot.getByRole("menu", { name: "Add files and more" });
    await addFiles.tap();
    await addMenu.getByRole("menuitem", { name: "Take a photo" }).waitFor();
    const addBox = await addFiles.boundingBox();
    check(
      addBox &&
        Math.min(addBox.width, addBox.height) >= 43.99 &&
        (await addMenu
          .locator('[role^="menuitem"]')
          .evaluateAll((items) =>
            items.every((item) => item.getBoundingClientRect().height >= 43.99),
          )),
      "the bot Add button and menu choices have 44px touch targets",
    );
    await page.setViewportSize({ width: 360, height: 340 });
    check(
      await eventually(page, () =>
        addMenu.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.top >= 7 &&
            box.bottom <= window.innerHeight &&
            el.scrollHeight > el.clientHeight &&
            el.clientHeight >= 44
          );
        }),
      ),
      "the open bot menu fits a short phone and scrolls",
    );
    await page.keyboard.press("End");
    check(
      await addMenu.evaluate((el) => {
        const box = el.getBoundingClientRect();
        const item = document.activeElement.getBoundingClientRect();
        return (
          el.contains(document.activeElement) && item.top >= box.top && item.bottom <= box.bottom
        );
      }),
      "the last bot menu choice is reachable on a short screen",
    );
    await page.setViewportSize({ width: 360, height: 640 });
    check(
      await eventually(page, () =>
        addMenu.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
      ),
      "the bot menu uses the extra space when the screen grows",
    );
    await page.keyboard.press("Escape");
    await addMenu.waitFor({ state: "hidden" });
    await botDraft.fill("Check this note");
    const picker = bot.locator('input[type="file"][multiple]');
    const note = (name) => ({ name, mimeType: "text/plain", buffer: Buffer.from("sample") });
    await picker.setInputFiles(note("old.txt"));
    const removeOld = bot.getByRole("button", { name: "Remove old.txt" });
    await removeOld.waitFor();
    await pauseNextPhoto();
    await picker.setInputFiles([
      { name: "pending.png", mimeType: "image/png", buffer },
      note("keep.txt"),
    ]);
    const botCancel = bot.getByRole("button", { name: "Cancel pending images" });
    await botCancel.waitFor();
    const removeKeep = bot.getByRole("button", { name: "Remove keep.txt" });
    await removeKeep.waitFor();
    const removeBox = await removeOld.boundingBox();
    // The panel may still be sliding in, and a moving 44px button can measure 43.99999.
    check(
      removeBox && Math.min(removeBox.width, removeBox.height) >= 43.99,
      "bot text files have a 44px removal target on phones",
    );
    await removeOld.tap();
    await botCancel.tap();
    await botCancel.waitFor({ state: "detached" });
    await page.evaluate(() => window.dispatchEvent(new Event("resume-photo")));
    await nextFrame(page);
    check(
      (await botDraft.inputValue()) === "Check this note" &&
        (await removeKeep.isVisible()) &&
        !(await removeOld.isVisible()) &&
        (await bot.getByRole("button", { name: "Send", exact: true }).isEnabled()),
      "cancelling bot photos keeps the draft and chosen text file ready to send",
    );
    await removeKeep.tap();
    // The only difference between these two attachments is at the end.
    const prefix = "projectnotes".repeat(5);
    const versions = [`${prefix}-draft.txt`, `${prefix}-final.txt`];
    await picker.setInputFiles(versions.map(note));
    const filesToSend = bot.getByRole("list", { name: "Files to send" });
    const removeVersion = (name) =>
      filesToSend.getByRole("button", { name: `Remove ${name}`, exact: true });
    await removeVersion(versions[1]).waitFor();
    for (const name of versions) {
      const fits = await filesToSend.getByText(name, { exact: true }).evaluate((label) => {
        const rect = label.getBoundingClientRect();
        const button = label.closest("li").querySelector("button").getBoundingClientRect();
        return (
          label.scrollWidth <= label.clientWidth + 1 &&
          label.scrollHeight <= label.clientHeight + 1 &&
          rect.left >= 0 &&
          rect.right <= button.left &&
          button.right <= window.innerWidth
        );
      });
      check(
        fits,
        `the phone shows the full ${name.slice(prefix.length)} filename and its remove button`,
      );
    }
    // Keep the message and Send in reach when the keyboard leaves a short viewport.
    const third = `${prefix}-archive.txt`;
    await picker.setInputFiles([
      note(third),
      { name: "preview.png", mimeType: "image/png", buffer },
    ]);
    const preview = bot.getByRole("button", { name: "Remove preview.png" });
    await preview.waitFor();
    await removeVersion(third).waitFor();
    await page.setViewportSize({ width: 360, height: 440 });
    const pending = bot.getByRole("group", { name: "Pending attachments" });
    check(
      await eventually(page, () =>
        pending.evaluate(
          (el) => el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth + 1,
        ),
      ),
      "a photo and three long filenames scroll vertically within the attachment tray",
    );
    await removeVersion(third).scrollIntoViewIfNeeded();
    const botSend = bot.getByRole("button", { name: "Send", exact: true });
    for (const control of [botDraft, botSend]) {
      check(
        await control.evaluate((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.top >= 0 &&
            box.bottom <= window.innerHeight &&
            el.contains(
              document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2),
            )
          );
        }),
        `${await control.getAttribute("aria-label")} remains reachable with the tray scrolled`,
      );
    }
    await removeVersion(third).tap();
    await preview.tap();
    await page.setViewportSize({ width: 360, height: 640 });
    await removeVersion(versions[0]).tap();
    check(
      !(await removeVersion(versions[0]).isVisible()) &&
        (await removeVersion(versions[1]).isVisible()),
      "removing the draft keeps the final file with the same prefix",
    );
    await removeVersion(versions[1]).tap();
    await botDraft.fill("");
    await page.keyboard.press("Escape");
    await bot.waitFor({ state: "hidden" });
    // Pressing a suggestion keeps the draft intact until the user activates it.
    const composer = page.getByPlaceholder(/^Describe the change/);
    await composer.fill("@");
    const suggestions = page.getByRole("list", { name: "Context suggestions" });
    await suggestions.waitFor();
    const rowVisible = (index) =>
      suggestions.evaluate((list, i) => {
        const row = [...list.children].at(i).getBoundingClientRect();
        const top = list.getBoundingClientRect().top + list.clientTop;
        return row.top >= top - 1 && row.bottom <= top + list.clientHeight + 1;
      }, index);
    check(
      await suggestions.evaluate((list) => list.scrollHeight > list.clientHeight),
      "the phone demo has more suggestions than fit at once",
    );
    await composer.press("ArrowUp");
    check(await eventually(page, () => rowVisible(-1)), "wrapping up reveals the last suggestion");
    await composer.press("ArrowDown");
    check(await eventually(page, () => rowVisible(0)), "wrapping down shows the first suggestion");
    check(
      await composer.evaluate((el) => document.activeElement === el && el.value === "@"),
      "browsing suggestions keeps focus and the draft in Composer",
    );
    const dismiss = page.getByRole("button", { name: "Dismiss suggestions", exact: true });
    const closeSize = await dismiss.boundingBox();
    check(
      closeSize && closeSize.width >= 44 && closeSize.height >= 44,
      "phone suggestions have a 44px dismiss button",
    );
    await dismiss.tap();
    await suggestions.waitFor({ state: "detached" });
    check(
      await composer.evaluate(
        (el) => document.activeElement === el && el.value === "@" && el.selectionStart === 1,
      ),
      "dismissing context suggestions keeps the caret and draft",
    );
    await composer.fill("Review @codeb");
    const source = page.getByRole("button", { name: /^codebase Search the indexed repo/i });
    await source.dispatchEvent("mousedown", { button: 0 });
    check((await composer.inputValue()) === "Review @codeb", "a press alone keeps the draft");
    await source.tap();
    check(
      await eventually(page, () =>
        composer.evaluate(
          (el) => el.value === "Review @codebase " && document.activeElement === el,
        ),
      ),
      "tapping a context suggestion inserts it and returns to Composer",
    );
    // The caret is put in place in the next frame. Before that, what is typed here would land beside the text.
    await nextFrame(page);
    await composer.fill("/f");
    const commands = page.getByRole("list", { name: "Command suggestions" });
    await commands.waitFor();
    await dismiss.tap();
    await commands.waitFor({ state: "detached" });
    check(
      await composer.evaluate((el) => document.activeElement === el && el.value === "/f"),
      "dismissing commands keeps the draft and focus",
    );
    await composer.press("i");
    await commands.waitFor();
    await page.getByRole("button", { name: /^\/fix Fix the selection/i }).press("Enter");
    check(
      await eventually(page, () =>
        composer.evaluate((el) => el.value === "/fix " && document.activeElement === el),
      ),
      "Enter on a focused command inserts it without sending",
    );
    await nextFrame(page);
    await composer.fill("");
    // A dismissed bot still has a hidden Send button in the document.
    const gap = await composer.evaluate((box) => {
      const select = box.form?.querySelector("select")?.getBoundingClientRect();
      const send = box.form?.querySelector("button[type=submit]")?.getBoundingClientRect();
      return select?.width && send?.width ? send.left - select.right : null;
    });
    check(
      gap !== null && gap >= 0,
      `on a 360px phone the model picker stops before the send button (${gap}px apart)`,
    );
    await page.getByText("Make listTasks return a number", { exact: true }).first().click();
    const build = page.locator("button:visible", { hasText: /^Build it$/ });
    await build.first().waitFor({ timeout: 60_000 });
    await build.last().click();
    await waitForText(page, /Held back: this change fails \d+ of \d+ checks/, 90_000);
    const codeHeight = () =>
      page.evaluate(() => {
        const scroller = [...document.querySelectorAll(".cm-scroller")].find(
          (el) => el.getBoundingClientRect().height > 0,
        );
        if (!scroller) return 0;
        // Composer lies over the bottom of the code here: what is under it cannot be read.
        const { top, bottom } = scroller.getBoundingClientRect();
        const pill = document.querySelector("[data-composer-pill]")?.getBoundingClientRect();
        return Math.round((pill?.height ? Math.min(bottom, pill.top) : bottom) - top);
      });
    // The layout settles after the red result renders: read the height once it stops changing.
    let code = -1;
    await eventually(page, async () => {
      const now = await codeHeight();
      const still = now === code;
      code = now;
      return still;
    });
    check(
      code >= 120,
      `with a red result on a 640px-tall phone the code keeps at least 120px (${code}px)`,
    );
    await page.locator(".cm-content").first().focus();
    await page.keyboard.press("Control+a");
    await page
      .getByRole("button", { name: "Fix this" })
      .waitFor({ timeout: 5000 })
      .catch(() => {});
    const under = await page.evaluate(async () => {
      const scroller = [...document.querySelectorAll(".cm-scroller")].find(
        (el) => el.getBoundingClientRect().height > 0,
      );
      scroller.scrollTop = scroller.scrollHeight;
      await new Promise((ok) => setTimeout(ok, 300));
      const pill = document.querySelector("[data-composer-pill]").getBoundingClientRect().top;
      const ends = {
        "the last line": [...scroller.querySelectorAll(".cm-line")].at(-1),
        "Fix this": [...document.querySelectorAll("button")].find((b) =>
          b.textContent.trim().startsWith("Fix this"),
        ),
      };
      return Object.entries(ends)
        .filter(([, el]) => !el || el.getBoundingClientRect().bottom > pill)
        .map(([name]) => name);
    });
    check(
      under.length === 0,
      `on a phone the end of the code and the buttons for selected text are clear of Composer${under.length ? `: not ${under.join(", ")}` : ""}`,
    );
    check(
      errors.length === 0,
      `short phone console is clean${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await page.close();
  }

  // 5c. A message on a phone: the navigation, the status bar and Composer's buttons stay free.
  {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const dock = page.locator(".ide-dock");
    await dock.getByRole("button", { name: "Composer" }).click();
    await page.getByRole("button", { name: "Import patch" }).first().click();
    await page
      .getByPlaceholder(/Paste a unified diff/)
      .fill("--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-# harbor-api\n+# harbor-api, first\n");
    await page.getByRole("button", { name: "Stage diffs" }).click();
    /** Where the message has come to rest, and what it leaves free. */
    const placed = () =>
      page.evaluate(() => {
        const message = document.querySelector("[data-sonner-toast]")?.getBoundingClientRect();
        const bar = document.querySelector(".ide-title").getBoundingClientRect();
        const form = [...document.querySelectorAll("form")].find((el) =>
          el.querySelector("select"),
        );
        return Boolean(
          message &&
          message.top >= bar.bottom &&
          message.bottom < form.getBoundingClientRect().top &&
          message.bottom < document.querySelector(".ide-dock").getBoundingClientRect().top,
        );
      });
    check(
      await eventually(page, placed, 3_000),
      "on a phone a message sits under the title bar, clear of Composer and the navigation",
    );
    check(errors.length === 0, `its console is clean${errors.length ? `: ${errors[0]}` : ""}`);
    await page.close();
  }

  // 5d. An iPhone zooms into a field whose text is under 16px, and the page stays that way. Only Safari there reads
  // the rule against it, so this test switches it on by hand.
  {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    });
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    await page.evaluate(() => {
      const rule = [...document.styleSheets]
        .flatMap((sheet) => [...sheet.cssRules])
        .find((one) => one instanceof CSSSupportsRule && /touch-callout/.test(one.conditionText));
      const style = document.createElement("style");
      style.textContent = [...(rule?.cssRules ?? [])].map((one) => one.cssText).join("\n");
      document.head.append(style);
    });
    for (const where of ["Composer", "the Preview"]) {
      if (where === "the Preview") await page.getByRole("button", { name: "Open preview" }).click();
      const fields = page.locator("input:visible, textarea:visible, select:visible");
      await fields.first().waitFor({ timeout: 10_000 });
      const sizes = await fields.evaluateAll((all) =>
        all.map((field) => Number.parseFloat(getComputedStyle(field).fontSize)),
      );
      check(
        sizes.length > 0 && sizes.every((size) => size >= 16),
        `on an iPhone no field in ${where} is small enough to zoom into (${sizes.join(", ")}px)`,
      );
      const box = await page
        .locator("textarea:visible")
        .first()
        .evaluate((area) => ({ text: area.scrollHeight, room: area.clientHeight }));
      const over = await pageOverflow(page);
      check(
        box.text <= box.room && over === 0,
        `its box in ${where} still shows both lines, and nothing scrolls sideways (${box.text}px of text in ${box.room}px, ${over}px over)`,
      );
    }
    await page.close();
  }

  // 6. Pages say what they are: the editor is one click from the landing page, each page has its own title, and an unknown address gets a real 404.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = watch(page);
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    const hrefs = await page
      .getByRole("link", { name: /Open the editor/ })
      .evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    check(
      hrefs.length > 0 && hrefs.every((href) => href === "/app"),
      `"Open the editor" goes straight to /app (${hrefs.join(", ")})`,
    );
    const primary = page.locator("main .mo-hero-cta");
    check(
      (await primary.getAttribute("href")) === "/check" &&
        (await primary.innerText()) === "Check a pull request",
      "the home page promotes the public checker as its primary action",
    );
    check(
      (await page
        .getByRole("navigation", { name: "Sections" })
        .getByRole("link", { name: "Check", exact: true })
        .getAttribute("href")) === "/check",
      "desktop navigation links directly to the public checker",
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    check(
      (await page
        .getByRole("navigation", { name: "Pages" })
        .getByRole("link", { name: "Check", exact: true })
        .getAttribute("href")) === "/check",
      "mobile navigation links directly to the public checker",
    );
    await page
      .getByRole("navigation", { name: "Pages" })
      .getByRole("link", { name: "Check", exact: true })
      .click();
    await page.waitForURL(`${base}/check`);
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const [path, title] of [
      ["/app", "Editor · Aperture"],
      ["/benchmark", "Benchmark · Aperture"],
      ["/proof", "Proof · Aperture"],
      ["/editor", "What the editor knows · Aperture"],
      ["/scoreboard", "Agent scoreboard · Aperture"],
      // Last: the check page's own test below starts on it.
      ["/check", "Check a pull request · Aperture"],
    ]) {
      await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
      check((await page.title()) === title, `${path} is titled "${title}" (${await page.title()})`);
    }
    // The check page reads a link before it asks GitHub anything: a wrong one is answered on the page.
    await page.getByLabel("GitHub pull request link").fill("https://github.com/acme/shop/issues/4");
    await page.getByRole("button", { name: "Check it" }).click();
    check(
      await page
        .getByRole("alert")
        .filter({ hasText: "That link is not a change on GitHub" })
        .isVisible(),
      "the check page says when a link is not a change",
    );
    // A network refusal must be retryable without contacting GitHub. Count
    // only the checker request, not unrelated account/metrics calls.
    let checks = 0;
    await page.route("**/_serverFn/**", async (route) => {
      if (route.request().postData()?.includes("example/harbor-api/12")) {
        checks++;
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await page.getByLabel("GitHub pull request link").fill("example/harbor-api#12");
    await page.getByRole("button", { name: "Check it" }).click();
    await page.getByRole("button", { name: "Retry check", exact: true }).waitFor();
    await page.getByRole("button", { name: "Retry check", exact: true }).click();
    await page.getByRole("button", { name: "Retry check", exact: true }).waitFor();
    check(checks === 2, "a failed check retries the same pull request");
    // A user who backed out of sign-in may still have this return saved.
    await page.evaluate(() =>
      sessionStorage.setItem("aperture-check-return", "example/harbor-api/12"),
    );
    await page.getByRole("button", { name: "Start a new check" }).click();
    await page.waitForURL(`${base}/check`);
    check(
      (await page.getByLabel("GitHub pull request link").inputValue()) === "" &&
        (await page.locator("[data-pull-check]").count()) === 0 &&
        (await page.evaluate(() => sessionStorage.getItem("aperture-check-return"))) === null,
      "start a new check clears the result, input and abandoned sign-in return",
    );
    await page.locator("[data-check-sample-toggle] summary").click();
    check(
      (await page.locator("[data-check-sample]").isVisible()) && checks === 2,
      "a recorded example can be opened without reading GitHub",
    );
    const missing = await page.goto(`${base}/no-such-page`, { waitUntil: "networkidle" });
    check(missing?.status() === 404, `an unknown address answers 404 (${missing?.status()})`);
    check(
      (await page.title()) === "Page not found · Aperture",
      `the 404 page is titled (${await page.title()})`,
    );
    check(
      await page.getByRole("heading", { level: 1, name: "There is no page here." }).isVisible(),
      "the 404 page has a heading and the site's own bar",
    );
    check(
      await page.getByRole("link", { name: "Open the editor" }).first().isVisible(),
      "the 404 page links back to the editor",
    );
    check(errors.length === 0, `404 console is clean${errors.length ? `: ${errors[0]}` : ""}`);
    await page.close();
  }

  // 6b. The bot page tells a visitor how it works right after the hero, and keeps the by-hand YAML steps for the end, on a computer and a phone.
  {
    for (const [where, viewport] of [
      ["on a computer", { width: 1440, height: 900 }],
      ["on a phone", { width: 390, height: 844 }],
    ]) {
      const page = await browser.newPage({ viewport });
      await page.goto(`${base}/bot`, { waitUntil: "networkidle" });
      const headings = await page.locator("main h2").allInnerTexts();
      check(
        headings[1]?.trim() === "How it works" &&
          headings.at(-1)?.trim() === "Add it to a repo by hand",
        `/bot ${where} opens with How it works after the hero and ends with the by-hand steps (${headings.map((h) => h.trim()).join(" > ")})`,
      );
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      check(wide <= 0, `/bot ${where} does not scroll sideways (${wide}px over)`);
      // The example chat further down keeps to its newest line without moving the page.
      const chat = page.locator("[data-chat-scroll]").first();
      await chat.waitFor({ timeout: 15_000 }).catch(() => {});
      const stand = () =>
        page.evaluate(() => {
          const box = document.querySelector("[data-chat-scroll]");
          return {
            hero: Math.round(document.querySelector("main h2").getBoundingClientRect().top),
            said: Math.round(box?.scrollTop ?? -1),
            left: Math.round(box ? box.scrollHeight - box.clientHeight - box.scrollTop : -1),
          };
        });
      const opened = await stand();
      check(
        opened.hero >= 0 && opened.hero < viewport.height / 2 && opened.said === 0,
        `/bot ${where} opens at its top, and so does its example chat (${JSON.stringify(opened)})`,
      );
      await chat.getByRole("button", { name: "What's broken right now?" }).click();
      const pressed = await stand();
      const stop = page.getByRole("button", { name: "Stop the answer" });
      await stop.waitFor({ timeout: 5000 }).catch(() => {});
      await stop.waitFor({ state: "detached", timeout: 30_000 }).catch(() => {});
      await page.waitForTimeout(300);
      const answered = await stand();
      check(
        answered.hero === pressed.hero && answered.left <= 1,
        `/bot ${where}: an answer scrolls in the chat, and the page stays (${JSON.stringify(answered)})`,
      );
      await page.close();
    }
  }

  // 6c. A link clicked before the page has loaded still leads there. Firefox and Safari then stop what the page was
  // still loading, which looks like a missing file; here the test stops it.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const held = [];
    let leaving = false;
    await page.route(/\/assets\/privacy-[^/]+\.js$/, async (route) => {
      if (leaving) await route.abort();
      else held.push(route);
    });
    await page.route(`${base}/benchmark`, async (route) => {
      leaving = true;
      for (const part of held) await part.abort();
      // Time enough for the page to load itself again, as it does over a missing file.
      await page.waitForTimeout(1_000);
      await route.continue();
    });
    // From the click on, whether the page was ever gone from the screen.
    await page.addInitScript(() => {
      window.addEventListener("beforeunload", () => {
        const look = () => {
          if (!document.querySelector("main")) sessionStorage.setItem("blank", "yes");
          requestAnimationFrame(look);
        };
        look();
      });
    });
    await page.goto(`${base}/privacy`, { waitUntil: "commit" });
    await page.waitForFunction(() => "__TSR_ROUTER__" in window);
    await page.locator('a[href="/benchmark"]:visible').first().click({ noWaitAfter: true });
    const at = () => new URL(page.url()).pathname;
    await eventually(page, () => at() === "/benchmark", 6_000);
    const blank = await page.evaluate(() => sessionStorage.getItem("blank") !== null);
    check(
      held.length > 0 && at() === "/benchmark" && !blank,
      `a link clicked before the page has loaded leads there, and the page stays on the screen until then (at ${at()}${blank ? ", it went blank" : ""})`,
    );
    await page.close();
  }

  // 7. The palette marks one row, a red row that comes in early does not read as the verdict, and a deleted line keeps its tint under the cursor.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    await page.keyboard.press("Control+p");
    await page.locator(".cmdk-item").first().waitFor({ timeout: 10_000 });
    // The click that opened the demo can still be resting on a row. Hover is not a second selection.
    await page.mouse.move(0, 0);
    const marked = await page.locator('.cmdk-item[data-selected="true"]').count();
    const painted = await page.locator(".cmdk-item").evaluateAll((items) => {
      const backgrounds = items.map((item) => getComputedStyle(item).backgroundColor);
      return backgrounds.filter((bg) => bg !== backgrounds[backgrounds.length - 1]).length;
    });
    check(
      marked === 1 && painted === 1,
      `the palette highlights the one selected row, not all of them (${marked} selected, ${painted} stand out)`,
    );
    await page.keyboard.type(">");
    check(
      (await page.locator("[cmdk-group-heading]", { hasText: /^Files$/ }).count()) === 0,
      "no empty Files heading when no file matches",
    );
    await page.keyboard.press("Backspace");
    await page.keyboard.type("theme light");
    const found = await page.locator(".cmdk-item").allTextContents();
    check(
      found.length === 1 && /light/i.test(found[0]),
      `the palette leaves only the commands that have the typed words (${found.length} rows: ${found[0]})`,
    );
    await page.keyboard.press("Escape");

    await page.getByText("Make listTasks return a number", { exact: true }).first().click();
    const build = page.locator("button:visible", { hasText: /^Build it$/ });
    await build.first().waitFor({ timeout: 60_000 });
    await build.last().click();
    const early = [];
    const until = Date.now() + 90_000;
    while (Date.now() < until) {
      // One read of the rows, Composer and the bar together: read apart, a check can finish in between
      // and a rightly held change looks like one counted too early.
      const seen = await page.evaluate(() => ({
        statuses: [...document.querySelectorAll("[data-check]")].map((row) => row.dataset.status),
        held: document.querySelectorAll('[data-staged-verdict="held"]').length > 0,
        bar: document.querySelector("[data-verdict-bar] [role=status]")?.textContent ?? "",
      }));
      if (
        seen.statuses.length &&
        !seen.statuses.includes("running") &&
        seen.statuses.includes("fail")
      )
        break;
      if (seen.statuses.includes("fail") && seen.statuses.includes("running")) {
        early.push(`${seen.bar}${seen.held ? " (Composer already says held)" : ""}`);
      }
      await page.waitForTimeout(200);
    }
    const counted = early.find((text) => /Held back|fails \d+ of|already says held/.test(text));
    check(
      !counted,
      `while a check still runs, neither the strip nor Composer counts failures yet (${counted ?? early[0] ?? "no early red seen"})`,
    );
    check(
      await waitForText(page, /Held back: this change fails \d+ of \d+ checks/, 30_000),
      "once every check is in, the red change is held back with its count",
    );
    // Sign-in is off here, so this is the signed-in editor: it keeps its one-confirm override.
    check(
      await page.locator('[data-apply="anyway"]').isVisible(),
      "signed in, a red check still offers Apply anyway beside Send back",
    );
    // The cursor lands on the first changed line, so in this demo the deleted line is the active one.
    const tint = await page.evaluate(() => {
      const active = document.querySelector(".cm-activeLine.cm-aperture-del");
      if (active)
        return getComputedStyle(active).backgroundImage.includes("gradient")
          ? "tinted"
          : "plain (active line paints over it)";
      const line = document.querySelector(".cm-aperture-del");
      if (!line) return "none";
      return getComputedStyle(line).backgroundColor !== "rgba(0, 0, 0, 0)" ? "tinted" : "plain";
    });
    check(
      tint === "tinted",
      `a deleted line keeps its red tint, also as the cursor line (${tint})`,
    );
    check(errors.length === 0, `red demo console is clean${errors.length ? `: ${errors[0]}` : ""}`);
    await page.close();
  }

  // 8. The check page leads with a real catch, and the landing page's Check card opens it.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${base}/check`, { waitUntil: "networkidle" });
    const first = page.locator("[data-example]").first();
    check(
      (await first.getAttribute("data-example")) === "red" &&
        /Copilot got something wrong/.test(await first.innerText()),
      `the first example on /check is a labelled red catch (${(await first.innerText()).replace(/\s+/g, " ")})`,
    );
    check(
      (await page.locator("[data-check-announce]").count()) === 1,
      "the check page has one live region for its verdict, there before any result",
    );
    await page.goto(`${base}/`, { waitUntil: "networkidle" });
    await page
      .getByRole("link", { name: /^Check/ })
      .first()
      .click();
    await page.waitForURL(/\/check/, { timeout: 10_000 }).catch(() => {});
    check(
      new URL(page.url()).pathname === "/check",
      `the landing Check card opens the check page (${page.url()})`,
    );
    await page.close();
  }

  // 8b. The whole page shares one account. When it can't be read, everything it opens comes back by itself.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    await page.locator(".cm-content").first().waitFor({ timeout: 15_000 });
    let down = false;
    let reads = 0;
    let reloaded = false;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) reloaded = true;
    });
    await page.route("**/_serverFn/**", async (route) => {
      // A request from demo setup can finish after reload. Classify it before awaiting I/O.
      const countRead = reloaded;
      const answer = await route.fetch().catch(() => null);
      if (!answer) return route.abort().catch(() => {});
      const body = await answer.text();
      const account = body.includes("byokSlots");
      if (account && countRead) reads++;
      return (
        account && down
          ? route.fulfill({ status: 503, body: "down" })
          : route.fulfill({ response: answer, body })
      ).catch(() => {});
    });
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Import patch" }).first().waitFor({ timeout: 10_000 });
    // The code editor loads a moment after the rest, and may ask again then.
    check(
      reads === 1 || reads === 2,
      `the parts of the editor share the account they read (${reads} reads)`,
    );
    // Whoever pays comes back with a token in the address that opens their billing page.
    await page.goto(`${base}/settings?tab=plan&checkout=done&customer_session_token=x`);
    check(
      page.url() === `${base}/settings?tab=plan&checkout=done`,
      `Settings keeps no billing token in its address (${page.url()})`,
    );
    down = true;
    await page.goto(`${base}/settings?tab=models`, { waitUntil: "networkidle" });
    const lost = page.getByText("Could not load your account.");
    await lost.waitFor({ timeout: 10_000 });
    down = false;
    check(
      await eventually(
        page,
        async () => (await lost.count()) === 0 && (await page.getByText("DeepSeek").count()) > 0,
        10_000,
      ),
      "Settings gets the account back by itself after an outage",
    );
    await context.close();
  }

  // 9. Text contrast, measured by axe, in the dark, warm (clay) and light themes: the main pages, and the editor holding a red result.
  {
    /**
     * Text failing 4.5:1 (3:1 when large) on the page as it stands. Most pages scroll inside a panel, not the
     * window, and axe cannot measure text scrolled out of a panel, so the window is first made as tall as the
     * content.
     */
    async function contrastFailures(page) {
      const size = page.viewportSize();
      const tall = await page.evaluate(() =>
        Math.max(
          document.documentElement.scrollHeight,
          ...[...document.querySelectorAll("body *")]
            .filter(
              (el) =>
                /auto|scroll/.test(getComputedStyle(el).overflowY) &&
                el.scrollHeight > el.clientHeight + 4,
            )
            .map((el) => el.scrollHeight - el.clientHeight + window.innerHeight),
        ),
      );
      if (tall > size.height) {
        const height = Math.min(tall + 40, 16_000);
        await page.setViewportSize({ width: size.width, height });
        await eventually(page, () => page.evaluate((h) => window.innerHeight === h, height));
      }
      await page.addScriptTag({ content: AXE_SOURCE });
      const found = await page.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: { type: "rule", values: ["color-contrast"] },
          resultTypes: ["violations", "incomplete"],
        });
        // axe leaves text of a character or two undecided (a step number, a count) even when it has measured
        // it: one with a measured ratio under the one it needs counts as failing too.
        const measuredLow = (node) => {
          const data = node.any[0]?.data;
          return (
            Boolean(data?.contrastRatio) &&
            data.contrastRatio < Number.parseFloat(data.expectedContrastRatio ?? "4.5")
          );
        };
        const describe = (node) =>
          `${node.target.join(" ")} ${node.any[0]?.data?.contrastRatio ?? "?"}:1 ("${node.html
            .replace(/<[^>]+>/g, "")
            .trim()
            .slice(0, 40)}")`;
        return [
          ...result.violations.flatMap((rule) => rule.nodes.map(describe)),
          ...result.incomplete.flatMap((rule) => rule.nodes.filter(measuredLow).map(describe)),
        ];
      });
      await page.setViewportSize(size);
      return found;
    }
    for (const theme of ["dark", "clay", "light"]) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await context.addInitScript((value) => {
        try {
          if (value === "light" || value === "clay")
            window.localStorage.setItem("aperture-theme", value);
          else window.localStorage.removeItem("aperture-theme");
        } catch {
          // Storage blocked: the page keeps its default theme, and the check below says which one it got.
        }
      }, theme);
      const page = await context.newPage();
      for (const path of [
        "/",
        "/app",
        "/bot",
        "/check",
        "/pricing",
        "/settings",
        "/scoreboard",
        "/proof",
        "/agent-check",
      ]) {
        await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
        const got = await page.evaluate(
          () => document.documentElement.getAttribute("data-theme") ?? "dark",
        );
        if (theme === "clay")
          check(got === "clay", `${path} opens in the warm theme (theme was ${got})`);
        const failing = await contrastFailures(page);
        check(
          failing.length === 0,
          `${path} in the ${theme} theme has no text under 4.5:1${got === theme || path === "/app" ? "" : ` (theme was ${got})`}${failing.length ? `: ${failing.slice(0, 3).join("; ")}` : ""}`,
        );
      }
      await page.goto(`${base}/app`, { waitUntil: "networkidle" });
      await openDemo(page);
      await page.getByText("Make listTasks return a number", { exact: true }).first().click();
      const build = page.locator("button:visible", { hasText: /^Build it$/ });
      await build.first().waitFor({ timeout: 60_000 });
      await build.last().click();
      await waitForText(page, /Held back: this change fails \d+ of \d+ checks/, 90_000);
      const all = page.getByRole("button", { name: /^Show all \d+ checks$/ });
      if (await all.first().isVisible()) await all.first().click();
      const failing = await contrastFailures(page);
      check(
        failing.length === 0,
        `the editor's red result in the ${theme} theme has no text under 4.5:1${failing.length ? `: ${failing.slice(0, 3).join("; ")}` : ""}`,
      );
      await context.close();
    }
    {
      // The warm theme was saved as "claude" before it was renamed: that choice still opens warm.
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
      await context.addInitScript(() => window.localStorage.setItem("aperture-theme", "claude"));
      const page = await context.newPage();
      await page.goto(`${base}/app`, { waitUntil: "networkidle" });
      const got = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
      check(got === "clay", `a saved "claude" theme opens as the warm one (theme was ${got})`);
      const saved = await page.evaluate(() => window.localStorage.getItem("aperture-theme"));
      check(saved === "clay", `and is saved again under its new name (saved ${saved})`);
      await context.close();
    }
  }

  // 10. The rest of WCAG 2.2 A and AA that axe can test (names, labels, roles, target size), on a computer and a phone.
  {
    /** axe's WCAG A/AA violations on the page as it stands; contrast has its own step (9). */
    async function wcagFailures(page) {
      await page.addScriptTag({ content: AXE_SOURCE });
      return page.evaluate(async () => {
        const result = await window.axe.run(document, {
          runOnly: {
            type: "tag",
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
          },
          rules: { "color-contrast": { enabled: false } },
          resultTypes: ["violations"],
        });
        return result.violations.flatMap((rule) =>
          rule.nodes.map((node) => `${rule.id} on ${node.target.join(" ")}`),
        );
      });
    }
    for (const phone of [false, true]) {
      const where = phone ? "on a phone" : "on a computer";
      const context = await browser.newContext(
        phone
          ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }
          : { viewport: { width: 1280, height: 900 } },
      );
      const page = await context.newPage();
      for (const path of [
        "/",
        "/app",
        "/bot",
        "/check",
        "/pricing",
        "/settings",
        "/settings?tab=agents",
        "/scoreboard",
        "/proof",
        "/agent-check",
        "/login",
      ]) {
        await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
        const failing = await wcagFailures(page);
        check(
          failing.length === 0,
          `${path} ${where} passes axe's WCAG A/AA rules${failing.length ? `: ${failing.slice(0, 3).join("; ")}` : ""}`,
        );
      }
      await page.goto(`${base}/app`, { waitUntil: "networkidle" });
      await openDemo(page);
      if (phone)
        await page
          .locator("button")
          .filter({ hasText: /^Composer$/ })
          .last()
          .click();
      await page.getByText("Make listTasks return a number", { exact: true }).first().click();
      const build = page.locator("button:visible", { hasText: /^Build it$/ });
      await build.first().waitFor({ timeout: 60_000 });
      let failing = await wcagFailures(page);
      check(
        failing.length === 0,
        `the editor's plan ${where} passes axe's WCAG A/AA rules${failing.length ? `: ${failing.slice(0, 3).join("; ")}` : ""}`,
      );
      await build.last().click();
      await waitForText(page, /Held back: this change fails \d+ of \d+ checks/, 90_000);
      const all = page.getByRole("button", { name: /^Show all \d+ checks$/ });
      if (await all.first().isVisible()) await all.first().click();
      failing = await wcagFailures(page);
      check(
        failing.length === 0,
        `the editor's red result ${where} passes axe's WCAG A/AA rules${failing.length ? `: ${failing.slice(0, 3).join("; ")}` : ""}`,
      );
      await context.close();
    }
  }

  // 11. The keyboard: each dialog takes focus, keeps Tab inside, closes on Escape and gives focus back; a pressed
  // button that goes away leaves focus in Composer; a file in the tree is one Tab stop, with F2 and Delete on keys.
  {
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const named = (el) =>
      (el?.getAttribute("aria-label") || el?.textContent || "")
        .trim()
        .replace(/\s+/g, " ")
        .slice(0, 40);
    // Unless a setting is on, Safari's own Tab passes over buttons and so leaves a dialog: every step has to be the dialog's.
    await page.evaluate(() => {
      window.tabsLeft = 0;
      window.addEventListener("keydown", (event) => {
        if (event.key === "Tab" && !event.defaultPrevented) window.tabsLeft += 1;
      });
    });
    for (const [label, opener, key] of [
      ["the file palette", 'button:has-text("Search harbor-api")', "Control+p"],
      ["File history", 'button[aria-label="File history"]', "Enter"],
      ["the agent board", 'button[aria-label="Agent board"]', "Enter"],
      ["New file", 'button[aria-label="New file"]', "Enter"],
      ["Open from GitHub", 'button[aria-label="Open project"]', null],
    ]) {
      await page.locator(opener).first().focus();
      const from = await page.evaluate(`(${named})(document.activeElement)`);
      if (key) await page.keyboard.press(key);
      else {
        // The Open project menu, then its GitHub item, by keyboard.
        await page.keyboard.press("Enter");
        await page
          .getByRole("menuitem", { name: /GitHub/ })
          .first()
          .focus();
        await page.keyboard.press("Enter");
      }
      const modal = page.locator('[role="dialog"][aria-modal="true"]');
      if (!(await eventually(page, async () => (await modal.count()) > 0))) {
        check(
          false,
          `${label} by keyboard opens as a modal dialog a screen reader knows about (no role="dialog" with aria-modal)`,
        );
        await page.keyboard.press("Escape");
        await eventually(
          page,
          async () => (await page.locator('[role="dialog"]:visible').count()) === 0,
        );
        continue;
      }
      const dialog = page.locator('[role="dialog"][aria-modal="true"]').last();
      const named_ =
        (await dialog.getAttribute("aria-label")) ||
        (await dialog.getAttribute("aria-labelledby")) ||
        "";
      let inside = await dialog
        .evaluate((el) => el.contains(document.activeElement))
        .catch(() => false);
      for (let tab = 0; tab < 12 && inside; tab += 1) {
        await page.keyboard.press(tab % 3 === 2 ? "Shift+Tab" : "Tab");
        inside = await dialog.evaluate((el) => el.contains(document.activeElement));
      }
      const tabsLeft = await page.evaluate(() => {
        const left = window.tabsLeft;
        window.tabsLeft = 0;
        return left;
      });
      await page.keyboard.press("Escape");
      const closed = await eventually(page, async () => (await modal.count()) === 0);
      // Focus goes back a moment after the dialog leaves: wait for it to land, then read where.
      const focused = () => page.evaluate(`(${named})(document.activeElement)`);
      await eventually(page, async () => (await focused()) === from);
      const back = await focused();
      check(
        Boolean(named_) && inside && tabsLeft === 0 && closed && back === from,
        `${label} by keyboard: a named dialog, focus stays inside it, Escape closes it, focus goes back (${[named_ ? "named" : "no name", inside ? "kept focus" : "focus left", `${tabsLeft} Tabs left to the browser`, closed ? "closed" : "still open", `back on "${back}"`].join(", ")})`,
      );
    }

    const pick = page.getByRole("button", { name: /Make listTasks return a number/ }).first();
    await pick.focus();
    await page.keyboard.press("Enter");
    check(
      await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA"),
      "choosing a suggestion by keyboard leaves focus in Composer's box, not at the top of the page",
    );
    await page
      .locator("button:visible", { hasText: /^Build it$/ })
      .first()
      .waitFor({ timeout: 60_000 });
    await page
      .locator("button:visible", { hasText: /^Build it$/ })
      .last()
      .focus();
    await page.keyboard.press("Enter");
    check(
      await page.evaluate(() => document.activeElement?.tagName === "TEXTAREA"),
      "Build it by keyboard leaves focus in Composer's box",
    );

    const row = page.getByRole("button", { name: "types.ts", exact: true });
    check(
      (await page
        .getByRole("button", { name: "Rename types.ts" })
        .getAttribute("tabindex", { timeout: 5_000 })) === "-1",
      "a file's Rename button is not a Tab stop of its own",
    );
    await row.focus();
    await page.keyboard.press("F2");
    check(
      await eventually(
        page,
        async () => (await page.locator('[role="dialog"][aria-label="Rename file"]').count()) === 1,
      ),
      "F2 on a file in the tree opens Rename",
    );
    await page.keyboard.press("Escape");

    // The tabs: which file is open is said, Delete closes one and goes on to the next, and the palette pins.
    const tabs = page.getByRole("group", { name: "Open files" });
    const current = (within) =>
      within.locator('[aria-current="true"]').evaluateAll((all) => all.map((el) => el.textContent));
    // Build it opens the file it changes, and once more when it is done: only then do the tabs stay as they are.
    await tabs
      .locator('[aria-current="true"]', { hasText: "store.ts" })
      .waitFor({ timeout: 60_000 });
    // Its change first: right after the press there is no Stop yet, which is not the same as done.
    await page.locator("[data-review-strip]").waitFor({ timeout: 60_000 });
    await page
      .getByRole("button", { name: "Stop", exact: true })
      .waitFor({ state: "detached", timeout: 60_000 });
    for (const name of ["types.ts", "router.ts"])
      await page.locator(".file-tree").getByRole("button", { name, exact: true }).dblclick();
    const both = [await current(tabs), await current(page.locator(".file-tree"))];
    check(
      both.every((names) => names.length === 1 && names[0].startsWith("router.ts")),
      `the open file is marked in its tab and in the tree (${JSON.stringify(both)})`,
    );
    const tab = (name) => tabs.getByRole("button", { name, exact: true });
    await tab("types.ts").focus();
    await page.keyboard.press("Delete");
    check(
      (await eventually(page, async () => (await tab("types.ts").count()) === 0)) &&
        (await eventually(page, () =>
          page.evaluate(() => document.activeElement?.textContent === "router.ts"),
        )),
      "Delete on a tab closes it, and the tab beside it has the focus",
    );
    await page.keyboard.press("Control+p");
    await page.keyboard.type("pin the open");
    await page.getByRole("option", { name: "Pin the open tab" }).waitFor({ timeout: 5_000 });
    await page.keyboard.press("Enter");
    check(
      await eventually(
        page,
        async () => (await tabs.locator('[aria-label="Unpin router.ts"]').count()) === 1,
      ),
      "the open file's tab can be pinned without a mouse",
    );
    await context.close();
  }

  // 12. Ctrl+Z takes back what was typed in the file on screen, and never writes another file's text into it.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    const folder = mkdtempSync(join(tmpdir(), "another-project-"));
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const code = page.locator(".cm-content").first();
    // A changed file's name in the tree ends with a mark.
    const file = (name) =>
      page
        .locator(".file-tree")
        .getByRole("button", { name: new RegExp(`^${name.replace(".", "\\.")}`) })
        .first();
    /** The file on screen once it starts with this. */
    const starts = (text) =>
      eventually(page, async () => (await code.innerText()).trimStart().startsWith(text), 5_000);
    const type = async (text) => {
      await code.click();
      await page.keyboard.press("Control+Home");
      await page.keyboard.insertText(text);
    };
    const undo = async () => {
      await code.click();
      await page.keyboard.press("Control+z");
      await page.waitForTimeout(150);
    };

    await file("README.md").click();
    await starts("# harbor-api");
    await type("TYPED IN THE README ");
    await file("types.ts").click();
    await eventually(page, async () => !(await code.innerText()).includes("harbor-api"), 5_000);
    const types = await code.innerText();
    await undo();
    check(
      (await code.innerText()) === types,
      "Ctrl+Z after opening another file leaves that file as it is",
    );
    await file("README.md").click();
    const back = await starts("TYPED IN THE README # harbor-api");
    await undo();
    check(
      back && (await starts("# harbor-api")),
      "back in the first file, Ctrl+Z takes back what was typed there",
    );

    // A search hit in a file that was open before: its line is shown, not the place the file was left at.
    await type(Array.from({ length: 300 }, (_, i) => `row ${i + 1}\n`).join(""));
    await page.keyboard.press("Control+Home");
    await file("types.ts").click();
    await eventually(page, async () => !(await code.innerText()).includes("row 1"), 5_000);
    await page.keyboard.press("Control+Shift+F");
    await page.getByRole("textbox", { name: "Search in files" }).fill("row 287");
    await page.getByRole("list", { name: "Search results" }).getByText("row 287").click();
    // The editor renders the cursor's line even off screen, so its place is what counts, once the view is at rest.
    await page.waitForTimeout(500);
    const onScreen = () =>
      page.evaluate(() => {
        const view = document.querySelector(".cm-scroller").getBoundingClientRect();
        const line = [...document.querySelectorAll(".cm-line")]
          .find((el) => el.textContent === "row 287")
          ?.getBoundingClientRect();
        return Boolean(line && line.top >= view.top && line.bottom <= view.bottom);
      });
    check(
      await eventually(page, onScreen, 3_000),
      "a search hit in a file that was open before scrolls to its line",
    );
    await page.getByRole("button", { name: "Back to files" }).click();
    await undo();
    check(await starts("# harbor-api"), "and Ctrl+Z takes the pasted lines back in one go");

    await type("BEFORE THE RENAME ");
    await file("README.md").focus();
    await page.keyboard.press("F2");
    await page.getByLabel("New path").fill("INTRO.md");
    await page.keyboard.press("Enter");
    await file("INTRO.md").waitFor({ timeout: 10_000 });
    await page.getByRole("dialog", { name: "Rename file" }).waitFor({ state: "detached" });
    await undo();
    check(await starts("# harbor-api"), "a renamed file keeps its Ctrl+Z");

    await type("BEFORE THE PREVIEW ");
    await page.getByRole("button", { name: "Preview", exact: true }).first().click();
    await page.getByRole("button", { name: "Close preview" }).first().waitFor({ timeout: 10_000 });
    await undo();
    check(await starts("# harbor-api"), "so does a file when the preview opens beside it");

    // A folder with a file of the same name as the one on screen.
    writeFileSync(join(folder, "INTRO.md"), "# Another project\n");
    await type("IN THE FIRST PROJECT ");
    await page.locator("input[webkitdirectory]").setInputFiles(folder);
    await page.getByRole("button", { name: "Replace it", exact: true }).click();
    const other = await starts("# Another project");
    await undo();
    check(
      other && (await starts("# Another project")),
      "in another project, Ctrl+Z does not bring the last project's text",
    );

    await page.keyboard.press("Control+p");
    await page.keyboard.type("harbor demo");
    await page.keyboard.press("Enter");
    const asks = page.getByRole("dialog", { name: "Replace this project?" });
    await asks.getByText("It stays in your account").waitFor({ timeout: 10_000 });
    await asks.getByRole("button", { name: "Keep this project" }).click({ timeout: 10_000 });
    check(
      (await asks.count()) === 0 && (await starts("# Another project")),
      "the demo from the palette asks before it replaces another project, and says who keeps it",
    );
    check(errors.length === 0, `Ctrl+Z console is clean${errors.length ? `: ${errors[0]}` : ""}`);
    rmSync(folder, { recursive: true, force: true });
    await context.close();
  }

  // 13. Undo takes out one change and keeps what was typed since. Where that is in the way, it asks first.
  // Clear chat leaves the run whose change waits.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const code = page.locator(".cm-content").first();
    const [bug, fix] = [
      "tasks.slice(start + 1, start + pageSize + 1)",
      "tasks.slice(start, start + pageSize)",
    ];
    /** Whether the open file comes to have all of these, and none of those. A waiting change is drawn between its lines. */
    const reads = (these, those) =>
      eventually(
        page,
        async () => {
          const now = (await code.locator(".cm-line").allInnerTexts()).join("\n");
          return these.every((text) => now.includes(text)) && !those.some((t) => now.includes(t));
        },
        5_000,
      );
    const apply = async () => {
      await waitForText(page, /Safe to apply/, 90_000);
      await page
        .getByRole("button", { name: /^(Apply \d+ files?|Apply anyway|Apply)$/ })
        .first()
        .click();
    };
    const undo = () => page.getByRole("button", { name: "Undo last" }).click();

    await page.getByRole("button", { name: "Fix the off-by-one in listTasks" }).click();
    await page
      .getByRole("button", { name: /Build it/ })
      .first()
      .click({ timeout: 60_000 });
    await apply();
    await page
      .locator(".file-tree")
      .getByRole("button", { name: /^store\.ts/ })
      .first()
      .click();
    await reads([fix], [bug]);
    await code.click();
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText("// typed since\n");
    await undo();
    check(
      (await reads([bug, "// typed since"], [fix])) &&
        (await waitForText(page, /Newer changes to src\/store\.ts stay\./, 5_000)),
      "Undo takes the run's change out of the file and keeps what was typed since",
    );
    const clearChat = () => page.getByRole("button", { name: "Clear chat" }).click();
    await clearChat();
    check(
      await waitForText(page, /Not cleared yet: src\/store\.ts has a staged change\./, 5_000),
      "Clear chat says that a change still waits, and leaves its run",
    );
    await apply();
    check(
      await reads([fix, "// typed since"], [bug]),
      "the change waits again, and Apply puts the file back as it was",
    );

    // The run's own line, written on by hand.
    await page.locator(".cm-line", { hasText: fix }).click();
    await page.keyboard.press("End");
    await page.keyboard.insertText(" // mine");
    await undo();
    check(
      (await waitForText(page, /src\/store\.ts was changed again at line \d+, and/, 5_000)) &&
        (await reads([`${fix}; // mine`, "// typed since"], [bug])),
      "where the run's own line was changed since, Undo names it and leaves the file alone",
    );
    await page
      .getByRole("button", { name: "Undo anyway" })
      .click({ timeout: 5_000 })
      .catch(() => {});
    check(
      await reads([bug, "// typed since"], [fix, "// mine"]),
      "Undo anyway puts that line back, and nothing else",
    );
    await page.getByRole("button", { name: "Reject src/store.ts" }).click();
    await clearChat();
    check(
      await eventually(page, () =>
        page.getByRole("button", { name: "Fix the off-by-one in listTasks" }).isVisible(),
      ),
      "with that change rejected, Clear chat empties the chat",
    );

    await page
      .locator(".file-tree")
      .getByRole("button", { name: /^README\.md/ })
      .click();
    await reads(["# harbor-api"], [bug]);
    await page
      .locator(".file-tree")
      .getByRole("button", { name: /^README\.md/ })
      .focus();
    await page.keyboard.press("F2");
    await page.getByLabel("New path").fill("INTRO.md");
    await page.keyboard.press("Enter");
    await page.getByRole("dialog", { name: "Rename file" }).waitFor({ state: "detached" });
    await code.click();
    await page.keyboard.press("Control+Home");
    await page.keyboard.insertText("TYPED IN THE RENAMED FILE ");
    await undo();
    const old = page.locator(".file-tree").getByRole("button", { name: /^README\.md/ });
    await old.waitFor({ timeout: 5_000 }).catch(() => {});
    await old.click().catch(() => {});
    check(
      await reads(["TYPED IN THE RENAMED FILE # harbor-api"], []),
      "undoing a rename brings the file back under its old name with what was typed in it",
    );
    check(errors.length === 0, `Undo console is clean${errors.length ? `: ${errors[0]}` : ""}`);
    await context.close();
  }

  // 14. Changes wait side by side. Applying one leaves the others. What goes with it is named first, and Undo brings it back.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const strip = page.locator("[data-review-strip]").first();
    const tabs = () => strip.locator("button[aria-pressed]").allInnerTexts();
    /** Whether these copies, and no others, come to have a tab. */
    const waiting = (...names) =>
      eventually(page, async () => (await tabs()).join() === names.join(), 5_000);
    const patch = async (path, from, to) => {
      await page.getByRole("button", { name: "Import patch" }).first().click();
      await page
        .getByPlaceholder(/Paste a unified diff/)
        .fill(`--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-${from}\n+${to}\n`);
      await page.getByRole("button", { name: "Stage diffs" }).click();
    };
    const [title, rules] = ["# harbor-api", "# Project rules"];
    await patch("README.md", title, `${title}, first`);
    await patch("README.md", title, `${title}, second`);
    await patch(".aperture.md", rules, `${rules}, patched`);
    const readme = page.locator(".file-tree").getByRole("button", { name: /^README\.md/ });
    /** Whether the README's first line comes to be this. */
    const reads = (line) =>
      eventually(
        page,
        async () => (await page.locator(".cm-line").first().innerText()) === line,
        5_000,
      );
    /**
     * Press what keeps a change, once it was read: a press right after another one counts as the same. The messages
     * about the last one lie over this button, and they stay for as long as the pointer rests on them, so it goes first.
     */
    const keep = async () => {
      await readme.hover();
      await page.waitForTimeout(800);
      await page.getByRole("button", { name: "Keep this" }).click();
    };
    await readme.click();

    const [first, second] = ["Patch to README.md", "Patch to README.md (2)"];
    check(
      await waiting(first, second, "Patch to .aperture.md"),
      "changes that do not fit together wait side by side, each with a name of its own",
    );
    await page.getByRole("button", { name: "Agent board" }).first().click();
    await page.getByRole("button", { name: "Compare" }).click();
    const [left, right] = ["Left run", "Right run"].map((name) => page.getByLabel(name));
    const compared = () =>
      Promise.all(
        [left, right].map((side) => side.evaluate((el) => el.selectedOptions[0]?.textContent)),
      );
    const options = await left.locator("option").allTextContents();
    const [onLeft, onRight] = await compared();
    await left.selectOption({ label: onRight });
    const changed = await compared();
    check(
      [...options].sort().join() === ["Patch to .aperture.md", first, second].sort().join() &&
        onLeft !== onRight &&
        changed.join() === [onRight, onLeft].join(),
      `the board tells two of the same name apart, and never compares a run with itself (${changed.join(" | ")})`,
    );
    await page.getByRole("button", { name: "Close the board" }).click();
    await page.getByRole("button", { name: "Agent board" }).first().click();
    const board = page.getByRole("dialog", { name: /^Agent board/ });
    check(
      (await board.count()) === 1 && (await board.getByText(/^Pasted patch/).count()) === 3,
      "opened again, the board is the board and not the last comparison, and says who made each change",
    );
    await page.getByRole("button", { name: "Close the board" }).click();
    await strip.getByText(/^Safe to apply/).waitFor({ timeout: 30_000 });
    check(
      (await page.locator("[data-staged-verdict]").count()) === 1 &&
        (await strip.locator("[data-drops]").count()) === 0,
      "the verdict is said of the change that was checked, and nothing goes with it",
    );
    check(
      (await page.getByText("Apply Patch to .aperture.md").isVisible()) &&
        (await page.getByText(/^Apply Patch to README/).count()) === 0,
      "the sidebar offers Apply only for the change that takes no other one out",
    );
    await page.getByRole("button", { name: "Apply", exact: true }).dblclick();
    check(
      await waiting(first, second),
      "a double click on Apply applies the change on screen, and the others go on waiting",
    );
    /** What is at the middle of the message on Apply, once it has slid into the window. */
    const underMessage = () =>
      page.evaluate(() => {
        const message = [...document.querySelectorAll("[data-sonner-toast]")].find((toast) =>
          toast.textContent.includes("Applied 1 file"),
        );
        if (!message) return "no message";
        const { x, y, width, height } = message.getBoundingClientRect();
        const under = document.elementFromPoint(x + width / 2, y + height / 2);
        if (!under) return "not in the window yet";
        return under.closest("[data-sonner-toaster]") ? "the message" : "the page";
      });
    check(
      await eventually(page, async () => (await underMessage()) === "the page", 3_000),
      "a message with nothing to press does not take the click meant for what lies under it",
    );
    check(
      (await strip.locator("[data-drops]").innerText()) ===
        `Drops “${first}”, which changes the same lines`,
      "a change that would have nothing left to put in is named before it goes",
    );
    await keep();
    check(
      (await reads(`${title}, second`)) && (await waiting()),
      "Keep applies the one on screen, and the other is gone",
    );
    await page.getByRole("button", { name: "Undo last" }).click();
    check((await reads(title)) && (await waiting(first, second)), "Undo brings both back");
    await strip.getByRole("button", { name: first, exact: true }).click();
    await keep();
    check(await reads(`${title}, first`), "and the other one can be kept instead");
    check(
      errors.length === 0,
      `side by side console is clean${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await context.close();
  }

  // 15. A change your bot hands to Composer is applied from its own panel, and only that one.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const task = "Fix the off-by-one in listTasks";
    // An earlier answer of the bot, which has a change for Composer.
    await context.addInitScript((task) => {
      if (window !== window.top || localStorage.getItem("aperture-summon-chat")) return;
      localStorage.setItem("aperture-summon-chat", "abcdef012345");
      localStorage.setItem(
        "aperture-bot-chat:private:abcdef012345",
        JSON.stringify([
          { id: "q", role: "user", text: "Why is the first task missing?" },
          { id: "a", role: "assistant", text: `It starts one too late.\n\n[[composer: ${task}]]` },
        ]),
      );
    }, task);
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    for (const word of ["first", "second"]) {
      await page.getByRole("button", { name: "Import patch" }).first().click();
      await page
        .getByPlaceholder(/Paste a unified diff/)
        .fill(`--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-# harbor-api\n+# ${word}\n`);
      await page.getByRole("button", { name: "Stage diffs" }).click();
    }
    await page.keyboard.press("Control+j");
    await page.getByRole("button", { name: "Have Composer do it" }).click();
    const card = page.getByRole("region", { name: "The change, in Composer" });
    const ready = card.getByText(/^Ready: 2 files changed/);
    const buttons = async () => (await card.getByRole("button").allInnerTexts()).join();
    await ready.waitFor({ timeout: 45_000 });
    check(
      (await card
        .getByText("Drops “Patch to README.md”, which changes the same lines.")
        .count()) === 1 && (await buttons()) === "Keep this,Show in Composer,Discard",
      "your bot names what goes with its change before you keep it",
    );
    await page.locator('[data-review-strip] button[aria-pressed="false"]').click();
    await card.getByText("Another one is on screen now.").waitFor({ timeout: 5_000 });
    check(
      (await buttons()) === "Show it in Composer",
      "it does not offer to apply or discard another change that is on screen",
    );
    await card.getByRole("button", { name: "Show it in Composer" }).click();
    await ready.waitFor({ timeout: 15_000 });
    await card.getByRole("button", { name: "Keep this" }).click();
    await card.getByText(/^Applied to your files/).waitFor({ timeout: 5_000 });
    // The same change, undone and applied again in Composer: the bot's card keeps up.
    const says = (words) =>
      eventually(page, async () => (await card.getByText(words).count()) === 1, 20_000);
    // Both buttons are under the bot's panel at this width, so they are pressed without the mouse.
    await page.getByRole("button", { name: "Undo last" }).press("Enter");
    const undone = await says(/^Ready: 1 file changed/);
    // Composer's own Apply comes before the card's on the page.
    await page.getByRole("button", { name: "Apply", exact: true }).first().press("Enter");
    check(
      undone && (await says(/^Applied to your files/)),
      "its card knows when that change is undone or applied in Composer",
    );
    await page.keyboard.press("Escape");
    await page
      .locator(".file-tree")
      .getByRole("button", { name: /^README\.md/ })
      .click();
    check(
      await eventually(
        page,
        async () => (await page.locator(".cm-line").first().innerText()) === "# second",
        5_000,
      ),
      "and Keep this applies the change it is about",
    );
    check(
      errors.length === 0,
      `your bot's change console is clean${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await context.close();
  }

  // 16. The page of a change that waits asks no other site for anything, until the person says so.
  {
    const asked = [];
    const site = createServer((req, res) => {
      asked.push(req.url);
      res.end();
    });
    await new Promise((resolve) => site.listen(0, "127.0.0.1", resolve));
    const outside = `127.0.0.1:${site.address().port}`;
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const lines = [
      "<!doctype html>",
      `<html><head><link rel="stylesheet" href="http://${outside}/style">`,
      `<link rel="prerender" href="http://${outside}/ahead"></head>`,
      `<body><h1>Hello</h1><img alt="" src="http://${outside}/picture">`,
      // A frame's own document, with its link spelled so that only a parser finds it.
      `<iframe srcdoc="&lt;li&#110;k rel=prerender href=http://${outside}/inside&gt;">`,
    ];
    await page.getByRole("button", { name: "Import patch" }).first().click();
    await page
      .getByPlaceholder(/Paste a unified diff/)
      .fill(
        `--- /dev/null\n+++ b/page.html\n@@ -0,0 +1,${lines.length} @@\n${lines.map((line) => `+${line}\n`).join("")}`,
      );
    await page.getByRole("button", { name: "Stage diffs" }).click();
    await page.getByAltText("After: the page as it renders").waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Preview", exact: true }).first().click();
    const note = page.locator("[data-page-outside]");
    await note.waitFor({ timeout: 15_000 });
    check(
      (await note.getByRole("status").innerText()) ===
        `Until you apply this change, the page loads nothing from ${outside}.` &&
        asked.length === 0,
      `a page that waits names the other sites it needs and asks them nothing${asked.length ? `: ${asked.join(" ")}` : ""}`,
    );
    await note.getByRole("button", { name: "Load them now" }).click();
    check(
      await eventually(
        page,
        async () => asked.includes("/style") && asked.includes("/picture"),
        5_000,
      ),
      "Load them now loads them",
    );
    await context.close();
    site.closeAllConnections();
    site.close();
  }

  // 17. The parts of the page that run the checks do not come, as in a tab from before a new version went live. Apply
  // waits, and the page loaded again brings the checks to the change that is still there.
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    const parts = /\/assets\/(bundle|tsc\.worker)-[^/]+\.js$/;
    await context.route(parts, (route) => route.fulfill({ status: 404, body: "" }));
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    await page.getByRole("button", { name: "Import patch" }).first().click();
    const [was, now] = ["start + 1, start + pageSize + 1", "start, start + pageSize"];
    const line = (inside) => `  return tasks.slice(${inside});`;
    await page
      .getByPlaceholder(/Paste a unified diff/)
      .fill(`--- a/src/store.ts\n+++ b/src/store.ts\n@@ -1 +1 @@\n-${line(was)}\n+${line(now)}\n`);
    await page.getByRole("button", { name: "Stage diffs" }).click();
    const strip = page.locator("[data-review-strip]");
    const verdict = strip.locator("[data-verdict-bar]");
    const again = verdict.getByRole("button", { name: "Reload the page" });
    await again.waitFor({ timeout: 30_000 }).catch(() => {});
    check(
      /^Reload the page to finish the checks/.test(await verdict.innerText()) &&
        (await page.getByRole("button", { name: /^Apply/ }).count()) === 0,
      "checks that did not load are not passed over: Apply waits, and the strip says what helps",
    );
    await context.unroute(parts);
    await again.click();
    await strip
      .locator('[data-check="types"][data-status="pass"]')
      .waitFor({ state: "attached", timeout: 30_000 })
      .catch(() => {});
    check(
      await eventually(
        page,
        async () => /^Safe to apply/.test(await verdict.innerText().catch(() => "")),
        30_000,
      ),
      "the page loaded again checks the change that was still there",
    );
    await context.close();
  }

  // 18. A patch opens the file it changes, and what an earlier run did can still be read after a reload.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const patch = async (was, now) => {
      await page.getByRole("button", { name: "Import patch" }).first().click();
      await page
        .getByPlaceholder(/Paste a unified diff/)
        .fill(`--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-${was}\n+${now}\n`);
      await page.getByRole("button", { name: "Stage diffs" }).click();
    };
    const apply = async () => {
      const button = page.getByRole("button", { name: /^Apply/ }).first();
      await button.click({ timeout: 30_000 });
      await button.waitFor({ state: "hidden", timeout: 10_000 });
    };
    await patch("# harbor-api", "# harbor-api, first");
    check(
      await eventually(
        page,
        async () => /^# harbor-api/.test(await page.locator(".cm-line").first().innerText()),
        5_000,
      ),
      "a patch opens the file it changes",
    );
    await apply();
    await patch("# harbor-api, first", "# harbor-api, second");
    await apply();
    // The browser's copy is written a moment after the change.
    await page.waitForFunction(() =>
      Object.values(localStorage).some((saved) => saved.includes("harbor-api, second")),
    );
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "File history" }).first().click();
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 10_000 }),
      page.getByRole("dialog").getByRole("button", { name: "Report" }).nth(1).click(),
    ]);
    const report = readFileSync(await download.path(), "utf8");
    check(
      report.includes("+ # harbor-api, first<") && report.includes("− # harbor-api<"),
      "after a reload the report of an earlier run still shows what it changed",
    );
    check(errors.length === 0, `its console is clean${errors.length ? `: ${errors[0]}` : ""}`);
    await context.close();
  }

  // 19. Best of 3: three attempts at one task, ranked by the checks, compared and opened.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    await page.locator("textarea").first().fill("Fix the off-by-one in listTasks");
    await page.getByRole("button", { name: "Add context, files and more" }).click();
    await page.getByRole("menuitem", { name: /Best of 3/ }).click();
    const confirm = page.getByRole("group", { name: "Start Best of 3" });
    await confirm.getByRole("button", { name: "Start" }).click();
    await page.getByRole("button", { name: "Agent board" }).first().click();
    const card = page.locator("[data-best-of]");
    await card.getByRole("button", { name: "Compare" }).waitFor({ timeout: 90_000 });
    // The recorded model answers each attempt alike.
    check(
      (await card.locator("[data-best-line]").innerText()) ===
        "3 attempts are clear, and they made the same change. Open Attempt 1." &&
        (await card.getByText(/the same change as Attempt 1$/).count()) === 2,
      "Best of 3 ranks its attempts, and says which made the same change",
    );
    await card.getByRole("button", { name: "Compare" }).click();
    const board = page.getByRole("dialog");
    const sides = ["Left attempt", "Right attempt"].map((name) => page.getByLabel(name));
    const shown = () =>
      Promise.all(sides.map((side) => side.evaluate((el) => el.selectedOptions[0]?.textContent)));
    const [left, right] = await shown();
    await sides[0].selectOption({ label: right });
    check(
      left !== right &&
        (await shown()).join() === [right, left].join() &&
        (await board.getByText("Both attempts made the same change.").count()) === 1,
      "two attempts are compared, never one with itself",
    );
    await board.getByRole("button", { name: "Open the best" }).click();
    await page
      .locator("[data-review-strip]")
      .getByText(/^Safe to apply/)
      .first()
      .waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Agent board" }).first().click();
    check(
      (await card.locator("[data-attempt]").count()) === 2 &&
        (await card.locator("[data-best-line]").innerText()) ===
          "2 more to open, and they made the same change." &&
        (await card.getByText("Best of 3 · 2 left").count()) === 1,
      "the one you open waits for review, and the card is about the two that are left",
    );
    check(
      errors.length === 0,
      `Best of 3 console is clean${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await context.close();
  }

  // 20. Two tabs of one browser: each shows the other's background work, and neither loses or stops it.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const open = async () => {
      const page = await context.newPage();
      errors.push(watch(page));
      await page.goto(`${base}/app`, { waitUntil: "networkidle" });
      await openDemo(page);
      return page;
    };
    const bestOf = async (page, task) => {
      await page.locator("textarea").first().fill(task);
      await page.getByRole("button", { name: "Add context, files and more" }).click();
      await page.getByRole("menuitem", { name: /Best of 3/ }).click();
      const confirm = page.getByRole("group", { name: "Start Best of 3" });
      await confirm.getByRole("button", { name: "Start" }).click();
    };
    const row = (page, task) => page.locator("[data-best-of-tray]").filter({ hasText: task });
    const [one, two] = [
      "Fix the off-by-one in listTasks",
      "Return 404 from getTask when the id is missing",
    ];
    const first = await open();
    await bestOf(first, one);
    await row(first, one).waitFor({ timeout: 10_000 });
    const second = await open();
    await second.getByRole("button", { name: "Agent board" }).first().click();
    const card = second.locator("[data-best-of]");
    check(
      (await eventually(
        second,
        async () => (await card.getByText("Working in another tab.").count()) === 3,
        5_000,
      )) && (await card.getByRole("button", { name: "Stop" }).count()) === 0,
      "work that runs in another tab is shown as working there",
    );
    await second.getByRole("button", { name: "Close the board" }).click();
    const pick = (page) => row(page, one).getByRole("button", { name: "Pick" });
    await pick(first).waitFor({ timeout: 90_000 });
    check(
      await eventually(second, async () => (await pick(second).count()) === 1, 5_000),
      "and once it is done there, it can be picked from here",
    );
    await bestOf(second, two);
    await row(first, two)
      .waitFor({ timeout: 5_000 })
      .catch(() => {});
    await first.reload({ waitUntil: "networkidle" });
    check(
      await eventually(first, async () => (await pick(first).count()) === 1, 5_000),
      "what one tab finished is still there after another one started something",
    );
    await second.close();
    const cut = row(first, two);
    check(
      (await eventually(
        first,
        async () => (await cut.getByText(/^Stopped: the tab closed/).count()) === 1,
        5_000,
      )) && (await cut.getByRole("button").allInnerTexts()).join() === "Run again,Discard",
      "work whose tab closed says so in Composer, and can be run again",
    );
    await cut.getByRole("button", { name: "Discard" }).click();
    check(
      (await eventually(first, async () => (await cut.count()) === 0, 5_000)) &&
        (await pick(first).count()) === 1,
      "discarding it leaves the other work alone",
    );
    const said = errors.flat();
    check(said.length === 0, `two tabs console is clean${said.length ? `: ${said[0]}` : ""}`);
    await context.close();
  }

  // 21. Background work on a phone: every button is big enough for a finger, and the page stays as wide as the screen.
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const page = await context.newPage();
    const errors = watch(page);
    await page.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(page);
    const message = page.locator("textarea").first();
    if (!(await message.isVisible()))
      await page.getByRole("button", { name: "Composer" }).last().click();
    await message.fill("Fix the off-by-one in listTasks");
    await page.getByRole("button", { name: "Add context, files and more" }).click();
    await page.getByRole("menuitem", { name: /Best of 3/ }).click();
    const confirm = page.getByRole("group", { name: "Start Best of 3" });
    await confirm.getByRole("button", { name: "Start" }).click();
    const small = (area) =>
      area.locator("button:visible, select:visible").evaluateAll((all) =>
        all
          .filter((el) => el.tabIndex >= 0)
          .map((el) => [el.getAttribute("aria-label") || el.textContent.trim(), el.offsetHeight])
          .filter(([, height]) => height < 44)
          .map(([name, height]) => `${name} ${height}px`),
      );
    const tray = page.getByLabel("Background runs");
    const board = page.getByRole("dialog");
    const pick = tray.getByRole("button", { name: "Pick" });
    await pick.waitFor({ timeout: 90_000 });
    const found = await small(tray);
    await pick.click();
    await board.locator("[data-best-of]").waitFor();
    found.push(...(await small(board)));
    const title = await board
      .getByRole("heading", { name: /^Agent board/ })
      .evaluate((el) => el.scrollWidth <= el.clientWidth);
    await board.locator("[data-best-of]").getByRole("button", { name: "Compare" }).click();
    await board.getByLabel("Left attempt").waitFor();
    found.push(...(await small(board)));
    check(
      found.length === 0,
      `background work has buttons for a finger${found.length ? `: ${found.join(", ")}` : ""}`,
    );
    check(
      title && (await page.evaluate(() => document.documentElement.scrollWidth)) <= 390,
      "and the board fits on a phone, its title too",
    );
    check(
      errors.length === 0,
      `background work on a phone has a clean console${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await context.close();
  }

  // 22. The same project in two tabs: each shows what the other does, and neither takes it back.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const open = async (waitUntil = "load") => {
      const page = await context.newPage();
      errors.push(watch(page));
      await page.goto(`${base}/app`, { waitUntil });
      return page;
    };
    const code = (page) => page.locator(".cm-content").first();
    const shows = (page, text) =>
      eventually(page, async () => (await code(page).innerText()).includes(text), 5_000);
    const typeAt = async (page, key, text) => {
      await page.bringToFront();
      await code(page).click();
      await page.keyboard.press(key);
      await page.keyboard.type(text);
    };
    const first = await open("networkidle");
    await openDemo(first);
    const second = await open();
    await code(second).waitFor();
    await typeAt(first, "Control+Home", "// from the first tab\n");
    check(
      await shows(second, "// from the first tab"),
      "what is typed in one tab shows in the other",
    );
    const message = first.locator("textarea").first();
    await message.fill("Fix the off-by-one in listTasks");
    await message.press("Enter");
    await first
      .getByRole("button", { name: /^Build it/ })
      .first()
      .click({ timeout: 30_000 });
    const strip = (page) => page.locator("[data-review-strip]").getByText("1 file staged").first();
    await strip(first).waitFor({ timeout: 30_000 });
    check(
      await strip(second)
        .waitFor({ timeout: 15_000 })
        .then(
          () => true,
          () => false,
        ),
      "a change made in one tab waits for review in both",
    );
    // A browser tells the other tabs of a save a moment later. Here that moment lasts until the second tab
    // has saved too, from what was there before.
    await second.evaluate((key) => {
      const { getItem, setItem } = Storage.prototype;
      const before = localStorage.getItem(key);
      Storage.prototype.getItem = function (name) {
        return name === key ? before : getItem.call(this, name);
      };
      Storage.prototype.setItem = function (name, value) {
        if (name === key) Object.assign(Storage.prototype, { getItem, setItem });
        setItem.call(this, name, value);
      };
    }, "aperture-workspace-v2");
    await typeAt(first, "Control+Home", "// unheard of\n");
    await first.waitForTimeout(400);
    await typeAt(second, "Control+End", "// from the second tab\n");
    const holds = (page) =>
      page.evaluate(() => {
        const { files } = JSON.parse(localStorage.getItem("aperture-workspace-v2"));
        const text = files["src/store.ts"];
        return text.includes("// unheard of") && text.includes("// from the second tab");
      });
    check(
      (await eventually(first, () => holds(first), 10_000)) &&
        (await shows(first, "// unheard of")) &&
        (await shows(second, "// from the second tab")),
      "a tab that saves before it has heard of the other's last save does not take it back",
    );
    // Neither answers the other's save with one of its own once both have everything.
    const writes = await idleSaves(second);
    check(
      writes <= 3,
      `two tabs with nothing to do leave the saved project alone (${writes} saves)`,
    );
    // The first tab is closed for good, and a click in the second takes nothing back.
    await first.close();
    await second.bringToFront();
    await second.getByText("index.ts").first().click();
    await second.waitForTimeout(400);
    await second.reload();
    await strip(second)
      .waitFor({ timeout: 15_000 })
      .catch(() => {});
    const kept = await second.evaluate(() => {
      const saved = JSON.parse(localStorage.getItem("aperture-workspace-v2"));
      return [
        saved.files["src/store.ts"].includes("// from the first tab"),
        saved.messages.some((m) => m.content === "Fix the off-by-one in listTasks"),
      ];
    });
    check(
      kept.every(Boolean) && (await strip(second).count()) === 1,
      "after the first tab is closed, a click in the second keeps its files, chat and waiting change",
    );
    // A tab with another project, and nothing done in it, does not put it in this one's place.
    const saved = () =>
      second.evaluate(() => JSON.parse(localStorage.getItem("aperture-workspace-v2")).name);
    const third = await open();
    await code(third).waitFor();
    const openFolder = async (page, file) => {
      const folder = mkdtempSync(join(tmpdir(), "other-project-"));
      writeFileSync(join(folder, file), "# Another project\n");
      await page.locator("input[webkitdirectory]").setInputFiles(folder);
      await page
        .getByRole("dialog")
        .getByRole("button", { name: "Replace it", exact: true })
        .click();
      return folder;
    };
    const folder = await openFolder(third, "OTHER.md");
    const opened = await eventually(third, async () => (await saved()) !== "harbor-api", 5_000);
    rmSync(folder, { recursive: true, force: true });
    await second.bringToFront();
    await second.getByText("store.ts").first().click();
    await second.waitForTimeout(400);
    await second.close({ runBeforeUnload: true });
    await third.waitForTimeout(300);
    const left = await third.evaluate(() =>
      Object.keys(JSON.parse(localStorage.getItem("aperture-workspace-v2")).files),
    );
    check(
      opened && left.join() === "OTHER.md",
      "a project opened in one tab stays the open one after a click in a tab with the last one",
    );
    // Two tabs, each with a project of its own and work in it: a reload gives each its own back.
    const fourth = await open();
    await code(fourth).waitFor();
    rmSync(await openFolder(fourth, "FOURTH.md"), { recursive: true, force: true });
    await fourth.getByText("FOURTH.md").first().waitFor();
    const loaded = async (page) => {
      await page.waitForTimeout(400);
      await page.reload();
      await code(page).waitFor();
    };
    await typeAt(fourth, "Control+Home", "// from the fourth tab\n");
    await fourth.waitForTimeout(400);
    await typeAt(third, "Control+Home", "From the third tab\n");
    await loaded(fourth);
    const fourthKept = await shows(fourth, "// from the fourth tab");
    await typeAt(fourth, "Control+Home", "// and again\n");
    await loaded(third);
    const thirdKept = await shows(third, "From the third tab");
    await loaded(fourth);
    check(
      fourthKept && thirdKept && (await shows(fourth, "// and again")),
      "two tabs with different projects each keep their own after a reload",
    );
    const said = errors.flat();
    check(
      said.length === 0,
      `one project in two tabs has a clean console${said.length ? `: ${said[0]}` : ""}`,
    );
    await context.close();
  }

  // 22b. A new project that is open in two tabs, and an account that takes its time: both tabs have something
  // to save before either has made the project there. It is made once, and both go on with it.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const code = (page) => page.locator(".cm-content").first();
    let slow = false;
    let made = 0;
    await context.route("**/_serverFn/**", async (route) => {
      const sent = route.request().postData() ?? "";
      // Only a request that makes a project says its name.
      if (slow && sent.includes('"harbor-api"')) made += 1;
      if (slow && route.request().method() === "POST")
        await new Promise((done) => setTimeout(done, 4_000));
      await route.continue().catch(() => {});
    });
    const first = await context.newPage();
    await first.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(first);
    const second = await context.newPage();
    await second.goto(`${base}/app`, { waitUntil: "networkidle" });
    await code(second).waitFor();
    slow = true;
    const type = async (page, text) => {
      await page.bringToFront();
      await code(page).click();
      await page.keyboard.press("Control+Home");
      await page.keyboard.type(text);
    };
    await type(first, "// one\n");
    // Longer than a tab waits for a pause in the typing: this one's first save is on its way.
    await first.waitForTimeout(3_000);
    await type(second, "// two\n");
    const isSaved = () =>
      second.evaluate(() => {
        const { projectId, revision } = JSON.parse(localStorage.getItem("aperture-workspace-v2"));
        return Boolean(projectId) && revision > 2;
      });
    const saved = await eventually(second, isSaved, 30_000);
    await type(first, "// three\n");
    const heard = await eventually(
      second,
      async () => (await code(second).innerText()).includes("// three"),
      5_000,
    );
    check(
      saved && heard && made === 1,
      `a new project in two tabs is made once in the account (${made}), and stays one`,
    );
    await context.close();
  }

  // 23. An answer that a reload or a closed tab cuts off says so, and can be asked for again.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    let slow = true;
    // The agent takes its time. Whoever asked is gone before it answers.
    await context.route("**/api/agent", async (route) => {
      if (slow) await new Promise((resolve) => setTimeout(resolve, 60_000).unref());
      await route.continue().catch(() => {});
    });
    const open = async () => {
      const page = await context.newPage();
      await page.goto(`${base}/app`);
      return page;
    };
    const first = await open();
    const errors = watch(first);
    await openDemo(first);
    const ask = async (page) => {
      const message = page.locator("textarea").first();
      await message.fill("Fix the off-by-one in listTasks");
      await message.press("Enter");
      await page.getByRole("button", { name: "Stop", exact: true }).waitFor();
    };
    const seen = (what) =>
      what.waitFor({ timeout: 10_000 }).then(
        () => true,
        () => false,
      );
    const elsewhere = (page) => page.getByText(/^Working in another tab/);
    const cutOff = (page) =>
      page.getByText("The page was reloaded or closed before this answer was finished.");
    await ask(first);
    const second = await open();
    check(
      (await seen(elsewhere(second))) && (await elsewhere(first).count()) === 0,
      "a second tab says that the first one is working",
    );
    await second.getByRole("button", { name: "Clear chat" }).click();
    check(
      (await seen(second.getByText("Not cleared yet: Composer is still working on this."))) &&
        (await elsewhere(second).count()) === 1 &&
        (await first.getByText("Fix the off-by-one in listTasks", { exact: true }).count()) > 0,
      "Clear chat in the second tab leaves the answer the first one is writing",
    );
    await first.reload();
    check(
      (await seen(cutOff(first))) && (await seen(cutOff(second))),
      "after a reload in the middle of a run, both tabs say that the answer was cut off",
    );
    slow = false;
    await first.getByRole("button", { name: "Retry", exact: true }).click();
    check(
      (await seen(first.getByRole("button", { name: /^Build it/ }).first())) &&
        (await seen(second.getByRole("button", { name: /^Build it/ }).first())) &&
        (await elsewhere(second).count()) === 0,
      "Retry asks again, and the finished answer is in both tabs",
    );
    slow = true;
    await ask(first);
    await seen(elsewhere(second));
    await first.close();
    check(await seen(cutOff(second).last()), "a tab closed in the middle of a run is told of too");
    check(
      errors.length === 0,
      `a cut-off run has a clean console${errors.length ? `: ${errors[0]}` : ""}`,
    );
    await context.close();
  }

  // 24. The same project in two tabs: what is pressed in both, before either has told the other, is done once.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const open = async () => {
      const page = await context.newPage();
      errors.push(watch(page));
      await page.goto(`${base}/app`, { waitUntil: "networkidle" });
      return page;
    };
    const sent = [];
    let down = true;
    await context.route("**/api/agent", async (route) => {
      sent.push(route.request().postDataJSON().instruction);
      await (down ? route.abort() : route.continue()).catch(() => {});
    });
    const first = await open();
    await openDemo(first);
    const second = await open();
    const both = async (button) => {
      const places = [button(first), button(second)];
      for (const place of places) await place.waitFor({ timeout: 30_000 });
      const [one, two] = await Promise.all(places.map((place) => place.elementHandle()));
      await one.evaluate((el) => el.click());
      await second.waitForTimeout(60);
      await two.evaluate((el) => el.click());
    };
    const saved = () =>
      second.evaluate(() => {
        const { commits, messages } = JSON.parse(localStorage.getItem("aperture-workspace-v2"));
        const asked = messages.filter(
          (m) => m.role === "user" && m.content.startsWith("Build it."),
        );
        const waiting = messages
          .flatMap((m) => m.edits ?? [])
          .filter((e) => e.status === "pending");
        return { commits: commits.length, asked: asked.length, waiting: waiting.length };
      });
    const message = first.locator("textarea").first();
    await message.fill("Fix the off-by-one in listTasks");
    await message.press("Enter");
    const retry = (page) => page.getByRole("button", { name: "Retry", exact: true }).first();
    await retry(second).waitFor({ timeout: 30_000 });
    down = false;
    sent.length = 0;
    await both(retry);
    const build = (page) => page.getByRole("button", { name: /^Build it/ }).first();
    await build(second).waitFor({ timeout: 30_000 });
    await second.waitForTimeout(500);
    check(sent.length === 1, `Retry pressed in both tabs asks once (${sent.length} sent)`);
    await both(build);
    const apply = (page) =>
      page.getByRole("button", { name: /^(Apply \d+ files?|Apply)$/ }).first();
    for (const page of [first, second]) await waitForText(page, /Safe to apply/, 60_000);
    const { asked } = await saved();
    const builds = sent.filter((text) => text.startsWith("Build it.")).length;
    check(
      builds === 1 && asked === 1,
      `Build it pressed in both tabs starts one run (${builds} sent, ${asked} in the chat)`,
    );
    await both(apply);
    await second.waitForTimeout(1_000);
    const applied = await saved();
    check(
      applied.commits === 1 && applied.waiting === 0,
      `Apply pressed in both tabs is one line in History (${applied.commits})`,
    );
    await both((page) => page.getByRole("button", { name: "Revert" }).first());
    await second.waitForTimeout(1_000);
    const reverted = await saved();
    check(
      reverted.commits === 0 && reverted.waiting === 1,
      `Revert pressed in both tabs puts the change back once (${reverted.waiting} waiting)`,
    );
    const writes = await idleSaves(second);
    check(writes <= 3, `and both tabs rest when all is done (${writes} saves)`);
    const said = errors.flat();
    check(
      said.length === 0,
      `pressing in both tabs leaves a clean console${said.length ? `: ${said[0]}` : ""}`,
    );
    await context.close();
  }

  // 25. A red change in two tabs: each checks it, and one of them sends it back. Last, for the key it saves.
  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    // The page takes the server for one with a real model, whose red change is fixed without being asked.
    // The answers are recorded ones all the same: the key goes nowhere.
    await context.route("**/_serverFn/**", async (route) => {
      const reply = await route.fetch().catch(() => null);
      const body = (await reply?.text().catch(() => null))?.replaceAll(
        '"s":"replay"',
        '"s":"model"',
      );
      if (body !== undefined) await route.fulfill({ response: reply, body }).catch(() => {});
    });
    // What the type check of both tabs needs last comes to both at once, so that they end together.
    const held = [];
    await context.route(/\/lib\.es5\.d-/, (route) => {
      held.push(route);
      if (held.length === 2) for (const one of held) void one.continue();
    });
    const sent = [];
    context.on("request", (request) => {
      if (request.url().endsWith("/api/agent")) sent.push(request.postDataJSON().instruction);
    });
    let slow = false;
    await context.route("**/api/agent", async (route) => {
      if (slow) await new Promise((resolve) => setTimeout(resolve, 60_000).unref());
      await route.continue().catch(() => {});
    });
    const open = async (path) => {
      const page = await context.newPage();
      await page.goto(`${base}${path}`, { waitUntil: "networkidle" });
      return page;
    };
    const first = await open("/settings");
    await first.getByPlaceholder("xai-…").fill(`xai-${"0".repeat(40)}`);
    await first.getByRole("button", { name: "Save key" }).click();
    await first.getByText("Not linked").first().waitFor({ state: "hidden" });
    await first.goto(`${base}/app`, { waitUntil: "networkidle" });
    await openDemo(first);
    const second = await open("/app");
    await first.getByText("Make listTasks return a number", { exact: true }).first().click();
    await first
      .getByRole("button", { name: /^Build it/ })
      .first()
      .click({ timeout: 30_000 });
    const fixes = () => sent.filter((text) => /TS2322/.test(text)).length;
    await eventually(second, async () => fixes() > 0, 60_000);
    await second.waitForTimeout(1_500);
    check(
      held.length === 2 && fixes() === 1,
      `a red change checked in both tabs is sent back once by itself (${fixes()} sent)`,
    );
    const back = (page) => page.getByRole("button", { name: /^Send back/ }).first();
    const places = [back(first), back(second)];
    for (const place of places) await place.waitFor({ timeout: 30_000 });
    const buttons = await Promise.all(places.map((place) => place.elementHandle()));
    sent.length = 0;
    slow = true;
    for (const button of buttons) await button.evaluate((el) => el.click());
    await second.waitForTimeout(1_500);
    check(fixes() === 1, `Send back pressed in both tabs starts one run (${fixes()} sent)`);
    // The first tab is still at it. The second one offers the button, and says why it sends nothing.
    await back(second).click();
    const said = await waitForText(second, /already working on this in another tab/, 5_000);
    await second.waitForTimeout(500);
    check(
      said && fixes() === 1,
      `Send back in the second tab waits for the first one's run (${fixes()} sent)`,
    );
    await second
      .getByRole("button", { name: "Make it a check" })
      .first()
      .evaluate((el) => el.click());
    await second.waitForTimeout(1_000);
    check(sent.length === 1, `and so does Make it a check (${sent.length} sent)`);
    await context.close();
  }
} finally {
  await browser.close();
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check${failures.length === 1 ? "" : "s"} failed.`);
  process.exit(1);
}
console.log("\nAll end-to-end checks passed.");
