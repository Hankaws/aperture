#!/usr/bin/env node
/**
 * The accessibility audit, as one command: the home page, /check, /chat, Settings, the docs, the
 * editor (with the recorded demo open), the Bots page and a team bot's chat (a test site's
 * made-up bot), in the dark and light themes, on a laptop, a phone and a phone on its side. Each page view is held to:
 *
 * - WCAG 2.2 A and AA as axe checks them (contrast, names, landmarks, target size, …);
 * - text 12px or more, the site's smallest size (the home page's pictures of the editor and the
 *   marks inside code are small on purpose: see SMALL_TEXT_ALLOWED);
 * - icons and status dots 3:1 or more against what is behind them (WCAG 1.4.11, which axe does
 *   not check);
 * - one main part and headings in order, which a screen reader finds its way by;
 * - no sideways scroll, on the phone also at 320px wide (WCAG 1.4.10).
 *
 * Each menu in OVERLAYS is then opened and held to the same, inside it, and must be on screen,
 * uncovered, close on Escape and give focus back to its button. A menu marked `leaves` also closes
 * when Tab goes on past it.
 *
 *   npm run dev                                              # in one terminal
 *   npm run audit:a11y                                       # http://127.0.0.1:8080
 *   npm run audit:a11y -- http://127.0.0.1:8098 --sign-in vera@example.com:password
 *   npm run audit:a11y -- --only editor,check --json audit.json
 *
 * With sign-in on, /chat, Settings and the editor need an account: pass --sign-in (or set
 * APERTURE_A11Y_SIGN_IN) with a password account the server knows, such as one from
 * APERTURE_TEST_PASSWORD_ACCOUNTS. Without one, those pages are skipped and the report says so.
 * With sign-in off (VITE_AUTH_ENABLED=false) every page opens as it is.
 *
 * It exits 1 when a page view fails, 2 on a bad argument. Set PW_CHROMIUM to use a browser binary
 * that is already installed.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { chromium } from "playwright";
import {
  AXE_PAGE_RULES,
  AXE_TAGS,
  MIN_TEXT_PX,
  NARROW,
  OVERLAYS,
  PAGES,
  SIZES,
  SMALL_TEXT_ALLOWED,
  THEMES,
  contrastRatio,
  isLoopback,
  overlayFindings,
  pageFindings,
  parseArgs,
  report,
} from "./a11y-rules.mjs";
import { testBrowserOptions } from "./test-browser.mjs";

const opts = parseArgs(process.argv.slice(2), process.env);
if (opts.error) {
  console.error(opts.error);
  process.exit(2);
}
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const pages = PAGES.filter((page) => !opts.only || opts.only.includes(page.name));

/** What the page shows, read in the browser: text sizes, graphic colours, sideways scroll. */
function probe({ minText, allowed, scope }) {
  const root = scope ? document.querySelector(scope) : document.body;
  const swatch = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  // Any CSS colour (oklch included) as sRGB bytes, through a canvas.
  const rgb = (color) => {
    swatch.clearRect(0, 0, 1, 1);
    swatch.fillStyle = "#000";
    swatch.fillStyle = color;
    swatch.fillRect(0, 0, 1, 1);
    return [...swatch.getImageData(0, 0, 1, 1).data];
  };
  const backdrop = (el) => {
    for (let n = el; n; n = n.parentElement) {
      const c = rgb(getComputedStyle(n).backgroundColor);
      if (getComputedStyle(n).backgroundColor !== "rgba(0, 0, 0, 0)" && c[3] > 200) return c;
    }
    return rgb(getComputedStyle(document.body).backgroundColor);
  };
  const where = (el) => {
    const label = el.closest("[aria-label],[title]");
    const name = label?.getAttribute("aria-label") || label?.getAttribute("title") || "";
    const cls = String(el.getAttribute("class") || "")
      .split(/\s+/)
      .slice(0, 3)
      .join(".");
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}${name ? ` "${name.slice(0, 40)}"` : ""}`;
  };
  const onScreen = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return (
      r.width > 1 &&
      r.height > 1 &&
      r.bottom > 0 &&
      r.top < innerHeight &&
      s.visibility !== "hidden" &&
      Number(s.opacity) > 0.1
    );
  };
  const exempt = (el) => allowed.some((selector) => el.closest(selector));

  const smallText = [];
  for (const el of root.querySelectorAll("*")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || exempt(el) || !onScreen(el)) continue;
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px < minText)
      smallText.push({ px, text: el.textContent.trim().slice(0, 30), where: where(el) });
  }

  const graphics = [];
  for (const el of root.querySelectorAll("svg")) {
    if (exempt(el) || !onScreen(el) || el.getBoundingClientRect().width < 8) continue;
    const ink = rgb(getComputedStyle(el).color);
    if (ink[3] < 50) continue;
    graphics.push({ kind: "icon", ink, bg: backdrop(el.parentElement || el), where: where(el) });
  }
  for (const el of root.querySelectorAll("span,div,i")) {
    const r = el.getBoundingClientRect();
    if (r.width > 12 || r.height > 12 || el.textContent.trim() || exempt(el) || !onScreen(el))
      continue;
    const ink = rgb(getComputedStyle(el).backgroundColor);
    if (ink[3] < 200) continue;
    graphics.push({ kind: "dot", ink, bg: backdrop(el.parentElement || el), where: where(el) });
  }
  const overflowX = scope ? 0 : document.documentElement.scrollWidth - innerWidth;
  return { smallText, graphics, overflowX };
}

async function signIn(page) {
  await page.goto(`${opts.base}/login?next=%2Fsettings`, { waitUntil: "load" });
  await page.getByRole("button", { name: /email/i }).first().click();
  await page.fill("input[type=email]", opts.signIn.email);
  await page.fill("input[type=password]", opts.signIn.password);
  await page.locator("input[type=password]").press("Enter");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

/** One page view, or with `scope` only the menu that selector names. */
async function audit(page, { demo = null, scope = null, narrow = false } = {}) {
  if (!(await page.evaluate(() => Boolean(window.axe)))) await page.addScriptTag({ content: AXE });
  const axe = await page.evaluate(
    async ({ tags, rules, scope }) => {
      const context = scope ? { include: [scope] } : document;
      const result = await window.axe.run(context, {
        runOnly: { type: "tag", values: tags },
        rules: Object.fromEntries((scope ? [] : rules).map((id) => [id, { enabled: true }])),
      });
      return result.violations.map((v) => ({
        id: v.id,
        help: v.help,
        nodes: v.nodes.map((n) => ({
          target: n.target.join(" "),
          summary: (n.any[0]?.message || n.all[0]?.message || "").slice(0, 140),
        })),
      }));
    },
    { tags: AXE_TAGS, rules: AXE_PAGE_RULES, scope },
  );
  const seen = await page.evaluate(probe, {
    minText: MIN_TEXT_PX,
    allowed: SMALL_TEXT_ALLOWED,
    scope,
  });
  const graphics = seen.graphics.map((g) => ({
    kind: g.kind,
    where: g.where,
    ratio: contrastRatio(g.ink, g.bg),
  }));
  return pageFindings({
    axe,
    smallText: seen.smallText,
    graphics,
    overflowX: seen.overflowX,
    narrowX: narrow ? await narrowOverflow(page) : 0,
    demo,
  });
}

/** How far the page scrolls sideways on the narrowest screen, which it then leaves again. */
async function narrowOverflow(page) {
  const before = page.viewportSize();
  await page.setViewportSize({ width: NARROW, height: before.height });
  await page.waitForTimeout(250);
  const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  await page.setViewportSize(before);
  await page.waitForTimeout(150);
  return over;
}

/** Whether an open menu is still there once Tab has moved the focus past it. */
async function staysOnTab(page, overlay, menu) {
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    // Tab may also close a menu while the focus is still beside it.
    await page.waitForTimeout(60);
    if (!(await menu.isVisible())) return false;
    const past = await page.evaluate(
      ({ shows, open }) => {
        const at = document.activeElement;
        const own = document.querySelector(shows);
        // The menu and the box around it, which holds its button or its field.
        return (
          Boolean(at && at !== document.body && !own?.parentElement?.contains(at)) &&
          !(open && at.closest(open))
        );
      },
      { shows: overlay.shows, open: typeof overlay.open === "string" ? overlay.open : null },
    );
    if (past) {
      await page.waitForTimeout(250);
      return menu.isVisible();
    }
  }
  return false;
}

/** Where a menu is: on screen, and what (if anything) lies over its middle and corners. */
function placeOf(selector) {
  const el = document.querySelector(selector);
  const r = el.getBoundingClientRect();
  const onScreen =
    r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
  // In from the corners far enough to be inside a rounded one (up to 1.5rem across).
  const inset = Math.min(12, r.width / 4, r.height / 4);
  const points = [
    [r.left + r.width / 2, r.top + r.height / 2],
    [r.left + inset, r.top + inset],
    [r.right - inset, r.top + inset],
    [r.left + inset, r.bottom - inset],
    [r.right - inset, r.bottom - inset],
  ];
  let covered = null;
  for (const [x, y] of points) {
    const hit = document.elementFromPoint(x, y);
    if (hit && !el.contains(hit)) {
      const cls = String(hit.getAttribute("class") || "")
        .split(/\s+/)
        .slice(0, 2)
        .join(".");
      covered = `${hit.tagName.toLowerCase()}${cls ? `.${cls}` : ""}`;
      break;
    }
  }
  return { onScreen, covered };
}

/** Open one menu, check it and what is in it, then close it with Escape. */
async function auditOverlay(page, overlay) {
  const menu = page.locator(overlay.shows).first();
  if (overlay.first) {
    const first = page.getByRole("button", { name: new RegExp(`^${overlay.first}`) });
    if (await first.count()) {
      await first.first().click();
      await page.waitForTimeout(2500);
    }
  }
  const press = async () => {
    // On a phone, the editor's panes take turns: show the one the menu belongs to.
    if (overlay.pane) {
      const tab = page.locator(overlay.pane).first();
      if (await tab.isVisible()) {
        await tab.click();
        await page.waitForTimeout(300);
      }
    }
    if (overlay.at) {
      const line = page.locator(".cm-line", { hasText: overlay.at.line }).first();
      // The editor draws only the lines on screen: on a small one, scroll down to find it.
      for (let i = 0; i < 20 && !(await line.count()); i++)
        await page
          .locator(".cm-scroller")
          .first()
          .evaluate((el) => el.scrollBy(0, el.clientHeight * 0.8))
          .then(
            () => page.waitForTimeout(150),
            () => {},
          );
      if (!(await line.count())) return;
      await line.click();
      await page.keyboard.press(overlay.at.end ? "End" : "Home");
      for (let i = 0; i < (overlay.at.column ?? 0); i++) await page.keyboard.press("ArrowRight");
      // Some characters selected from there, for what shows only with a selection.
      for (let i = 0; i < (overlay.at.select ?? 0); i++)
        await page.keyboard.press("Shift+ArrowRight");
    }
    if (overlay.keys) await page.keyboard.press(overlay.keys);
    else
      for (const step of [overlay.open].flat()) {
        // A list is clicked in turn: a button, then an item in the menu it opened.
        const button = page.locator(step).first();
        if (await button.count()) await button.click({ timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(200);
      }
    await page.waitForTimeout(400);
  };
  await press();
  for (let waited = 0; overlay.retryFor && waited < overlay.retryFor; waited += 2000) {
    if (await menu.isVisible()) break;
    await page.waitForTimeout(1600);
    await press();
  }
  if (!(await menu.isVisible())) return overlayFindings({ opened: false });
  const place = await page.evaluate(placeOf, overlay.shows);
  const inside = await audit(page, { scope: overlay.shows });
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);
  const closesOnEscape = !(await menu.isVisible());
  // Opened by a shortcut, or from a menu (which is gone by then): no one button to go back to.
  const focusBack =
    overlay.keys || Array.isArray(overlay.open)
      ? null
      : await page.evaluate((s) => Boolean(document.activeElement?.closest(s)), overlay.open);
  let stays = false;
  if (closesOnEscape && overlay.leaves) {
    await press();
    // Not opening a second time would pass for closing: said as what it is.
    if (!(await menu.isVisible())) return ["does not open a second time", ...inside];
    stays = await staysOnTab(page, overlay, menu);
  }
  // Still open: start the next menu from a fresh page rather than click somewhere that navigates.
  if (!closesOnEscape || stays) {
    await page.reload({ waitUntil: "load" });
    await page.waitForTimeout(1500);
  }
  return [
    ...overlayFindings({ opened: true, ...place, closesOnEscape, focusBack, stays }),
    ...inside,
  ];
}

const browser = await chromium.launch(testBrowserOptions());
const results = [];

/**
 * Opens /check's example once in a fresh tab, so the site counts it and /proof's "Does the
 * example help?" has a chart to judge. True when it was counted.
 */
async function openExamples() {
  const context = await browser.newContext();
  const page = await context.newPage();
  // The count goes out in the background: wait for the server to take it, not a fixed time.
  const taken = (event) =>
    page.waitForResponse(
      (res) =>
        res.request().method() === "POST" && (res.request().postData() ?? "").includes(event),
      { timeout: 30_000 },
    );
  try {
    await page.goto(`${opts.base}/check`, { waitUntil: "networkidle" });
    const check = taken("example-check");
    await page.locator("[data-check-sample-toggle] summary").first().click({ timeout: 10_000 });
    await check;
    // Read back once it is in, which also leaves /api/counts holding it for /proof.
    const counts = await (await page.request.get(`${opts.base}/api/counts`)).json();
    return counts.events["example-check"].total > 0;
  } catch {
    return false;
  } finally {
    await context.close();
  }
}
const wantsCounts = pages.some((spec) => spec.counts) && isLoopback(opts.base);
const counted = wantsCounts && (await openExamples());
if (wantsCounts && !counted)
  console.warn("The examples could not be opened and counted: /proof is judged without its chart.");

try {
  for (const theme of THEMES)
    for (const size of SIZES) {
      const themed = async () => {
        const made = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          reducedMotion: "reduce",
        });
        await made.addInitScript((t) => {
          try {
            localStorage.setItem("aperture-theme", t);
          } catch {
            // Storage blocked: the page opens in its default theme instead.
          }
        }, theme);
        return made;
      };
      const context = await themed();
      const signedPage = await context.newPage();
      if (opts.signIn) await signIn(signedPage);
      // Pages seen as a visitor (`signedOut`) get a context of their own, never signed in.
      let visitor = null;
      const visitorPage = async () => {
        visitor ??= await themed();
        return visitor.pages()[0] ?? visitor.newPage();
      };
      for (const spec of pages) {
        const page = spec.signedOut ? await visitorPage() : signedPage;
        const row = { page: spec.name, theme, size: size.name, findings: [] };
        await page.goto(`${opts.base}${spec.path}`, { waitUntil: "load" });
        await page.waitForTimeout(1500);
        // A fold to open first, such as /check's example result.
        if (spec.open)
          await page
            .locator(spec.open)
            .first()
            .click({ timeout: 5000 })
            .catch(() => {});
        // What has to be on screen before the page is judged, such as a check's result.
        let notReady = null;
        const ready = spec.ready ?? (spec.counts && counted ? "[data-example-counts]" : null);
        if (ready)
          await page
            .locator(ready)
            .first()
            .waitFor({ timeout: 20_000 })
            .catch(() => (notReady = `never showed ${ready}`));
        if (!spec.path.startsWith("/login") && new URL(page.url()).pathname.startsWith("/login")) {
          row.skipped = "needs sign-in";
          results.push(row);
          continue;
        }
        let demo = null;
        if (spec.demo) {
          // An empty editor must offer the demo at every size: not there, or covered, fails the view.
          // One with a project open already (an account that has used it) has no demo to offer.
          const button = page.getByRole("button", { name: "Try the demo" });
          if (!(await button.count()))
            demo = (await page.locator(".cm-content").count()) ? null : "not on the page";
          else
            await button
              .first()
              .click({ timeout: 5000 })
              .catch(() => (demo = "covered by something else"));
          await page.waitForTimeout(3000);
        }
        row.findings = [
          ...(notReady ? [notReady] : []),
          ...(await audit(page, { demo, narrow: size.name === "phone" })),
        ];
        results.push(row);
        process.stdout.write(row.findings.length ? "✗" : "·");
        for (const overlay of OVERLAYS)
          if (overlay.page === spec.name && (!overlay.sizes || overlay.sizes.includes(size.name))) {
            const opened = { page: `${spec.name} › ${overlay.name}`, theme, size: size.name };
            opened.findings = await auditOverlay(page, overlay);
            results.push(opened);
            process.stdout.write(opened.findings.length ? "✗" : "·");
          }
      }
      await context.close();
      await visitor?.close();
    }
} finally {
  await browser.close();
}
process.stdout.write("\n");
const { text, ok } = report(results);
console.log(text);
if (opts.json) writeFileSync(opts.json, `${JSON.stringify(results, null, 2)}\n`);
process.exit(ok ? 0 : 1);
