#!/usr/bin/env node
/**
 * The accessibility audit, as one command: the home page, /check, /chat, Settings, the docs and
 * the editor (with the recorded demo open), in the dark and light themes, on a laptop, a phone
 * and a phone on its side. Each page view is held to:
 *
 * - WCAG 2.2 A and AA as axe checks them (contrast, names, landmarks, target size, …);
 * - text 12px or more, the site's smallest size (the home page's pictures of the editor and the
 *   marks inside code are small on purpose: see SMALL_TEXT_ALLOWED);
 * - icons and status dots 3:1 or more against what is behind them (WCAG 1.4.11, which axe does
 *   not check);
 * - no sideways scroll.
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
  AXE_TAGS,
  MIN_TEXT_PX,
  PAGES,
  SIZES,
  SMALL_TEXT_ALLOWED,
  THEMES,
  contrastRatio,
  pageFindings,
  parseArgs,
  report,
} from "./a11y-rules.mjs";

const opts = parseArgs(process.argv.slice(2), process.env);
if (opts.error) {
  console.error(opts.error);
  process.exit(2);
}
const AXE = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const pages = PAGES.filter((page) => !opts.only || opts.only.includes(page.name));

/** What the page shows, read in the browser: text sizes, graphic colours, sideways scroll. */
function probe({ minText, allowed }) {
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
  for (const el of document.body.querySelectorAll("*")) {
    const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (!own || exempt(el) || !onScreen(el)) continue;
    const px = parseFloat(getComputedStyle(el).fontSize);
    if (px < minText)
      smallText.push({ px, text: el.textContent.trim().slice(0, 30), where: where(el) });
  }

  const graphics = [];
  for (const el of document.body.querySelectorAll("svg")) {
    if (exempt(el) || !onScreen(el) || el.getBoundingClientRect().width < 8) continue;
    const ink = rgb(getComputedStyle(el).color);
    if (ink[3] < 50) continue;
    graphics.push({ kind: "icon", ink, bg: backdrop(el.parentElement || el), where: where(el) });
  }
  for (const el of document.body.querySelectorAll("span,div,i")) {
    const r = el.getBoundingClientRect();
    if (r.width > 12 || r.height > 12 || el.textContent.trim() || exempt(el) || !onScreen(el))
      continue;
    const ink = rgb(getComputedStyle(el).backgroundColor);
    if (ink[3] < 200) continue;
    graphics.push({ kind: "dot", ink, bg: backdrop(el.parentElement || el), where: where(el) });
  }
  return { smallText, graphics, overflowX: document.documentElement.scrollWidth - innerWidth };
}

async function signIn(page) {
  await page.goto(`${opts.base}/login?next=%2Fsettings`, { waitUntil: "load" });
  await page.getByRole("button", { name: /email/i }).first().click();
  await page.fill("input[type=email]", opts.signIn.email);
  await page.fill("input[type=password]", opts.signIn.password);
  await page.locator("input[type=password]").press("Enter");
  await page.waitForURL((url) => !url.pathname.startsWith("/login"), { timeout: 30_000 });
}

async function audit(page) {
  await page.addScriptTag({ content: AXE });
  const axe = await page.evaluate(async (tags) => {
    const result = await window.axe.run(document, { runOnly: { type: "tag", values: tags } });
    return result.violations.map((v) => ({
      id: v.id,
      help: v.help,
      nodes: v.nodes.map((n) => ({
        target: n.target.join(" "),
        summary: (n.any[0]?.message || n.all[0]?.message || "").slice(0, 140),
      })),
    }));
  }, AXE_TAGS);
  const seen = await page.evaluate(probe, { minText: MIN_TEXT_PX, allowed: SMALL_TEXT_ALLOWED });
  const graphics = seen.graphics.map((g) => ({
    kind: g.kind,
    where: g.where,
    ratio: contrastRatio(g.ink, g.bg),
  }));
  return pageFindings({ axe, smallText: seen.smallText, graphics, overflowX: seen.overflowX });
}

const browser = await chromium.launch(
  process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {},
);
const results = [];
try {
  for (const theme of THEMES)
    for (const size of SIZES) {
      const context = await browser.newContext({
        viewport: { width: size.width, height: size.height },
        reducedMotion: "reduce",
      });
      await context.addInitScript((t) => {
        try {
          localStorage.setItem("aperture-theme", t);
        } catch {
          // Storage blocked: the page opens in its default theme instead.
        }
      }, theme);
      const page = await context.newPage();
      if (opts.signIn) await signIn(page);
      for (const spec of pages) {
        const row = { page: spec.name, theme, size: size.name, findings: [] };
        await page.goto(`${opts.base}${spec.path}`, { waitUntil: "load" });
        await page.waitForTimeout(1500);
        if (new URL(page.url()).pathname.startsWith("/login")) {
          row.skipped = "needs sign-in";
          results.push(row);
          continue;
        }
        let note = null;
        if (spec.demo) {
          const demo = page.getByRole("button", { name: "Try the demo" });
          // Covered by another panel at some sizes: audit the editor as it is, and say so.
          if (await demo.count())
            await demo
              .first()
              .click({ timeout: 5000 })
              .catch(
                () => (note = "the demo button was covered, so the editor was audited without it"),
              );
          await page.waitForTimeout(3000);
        }
        row.findings = await audit(page);
        if (note) row.note = note;
        results.push(row);
        process.stdout.write(row.findings.length ? "✗" : "·");
      }
      await context.close();
    }
} finally {
  await browser.close();
}
process.stdout.write("\n");
const { text, ok } = report(results);
console.log(text);
if (opts.json) writeFileSync(opts.json, `${JSON.stringify(results, null, 2)}\n`);
process.exit(ok ? 0 : 1);
