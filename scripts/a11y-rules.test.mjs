import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contrastRatio,
  isLoopback,
  MIN_GRAPHIC_CONTRAST,
  overlayFindings,
  OVERLAYS,
  PAGES,
  pageFindings,
  parseArgs,
  report,
  SIZES,
} from "./a11y-rules.mjs";

test("contrast is WCAG's: black on white is 21:1, a colour on itself 1:1", () => {
  assert.equal(contrastRatio([0, 0, 0], [255, 255, 255]).toFixed(1), "21.0");
  assert.equal(contrastRatio([255, 255, 255], [0, 0, 0]).toFixed(1), "21.0");
  assert.equal(contrastRatio([120, 120, 120], [120, 120, 120]), 1);
  // The light theme's subtle grey on its surface, measured in the editor: 4.79:1.
  assert.equal(contrastRatio([107, 107, 117], [244, 244, 245]).toFixed(2), "4.79");
});

test("a page's findings: axe, small text, faint graphics, sideways scroll, each said once", () => {
  const findings = pageFindings({
    axe: [
      {
        id: "color-contrast",
        help: "Elements must meet minimum color contrast ratio thresholds",
        nodes: [
          { target: ".muted", summary: "contrast 3.1:1" },
          { target: ".muted", summary: "contrast 3.1:1" },
        ],
      },
    ],
    smallText: [{ px: 11, text: "Ready", where: "div.ide-status" }],
    graphics: [
      { kind: "icon", ratio: 2.4, where: "svg Rename store.ts" },
      { kind: "dot", ratio: MIN_GRAPHIC_CONTRAST, where: "span.bg-ok" },
    ],
    overflowX: 4.4,
  });
  assert.deepEqual(findings, [
    "color-contrast: .muted (contrast 3.1:1)",
    'text under 12px: 11px "Ready" (div.ide-status)',
    "icon under 3:1: 2.40:1 (svg Rename store.ts)",
    "scrolls sideways by 4px",
  ]);
  assert.deepEqual(pageFindings({ overflowX: 1, narrowX: 1 }), []);
  assert.deepEqual(pageFindings({ narrowX: 47 }), ["scrolls sideways by 47px at 320px wide"]);
  assert.deepEqual(pageFindings({ demo: "covered by something else" }), [
    '"Try the demo" can\'t be clicked: covered by something else',
  ]);
});

test("the report lists what fails and counts it; all clear says what was held", () => {
  const pass = { page: "home", theme: "light", size: "phone", findings: [] };
  const skip = {
    page: "chat",
    theme: "light",
    size: "phone",
    findings: [],
    skipped: "needs sign-in",
  };
  const fail = {
    page: "docs",
    theme: "cursor",
    size: "phone",
    findings: ["scrolls sideways by 8px"],
  };
  const bad = report([pass, skip, fail]);
  assert.equal(bad.ok, false);
  assert.equal(
    bad.text,
    "✗ docs · cursor · phone\n    scrolls sideways by 8px\n– skipped 1: chat (needs sign-in)\n1 of 2 page views fail.",
  );
  const good = report([pass, pass]);
  assert.equal(good.ok, true);
  assert.match(good.text, /^All 2 page views pass: WCAG 2\.2 AA/);
});

test("arguments: a URL, a sign-in from the flag or the environment, a page list, a JSON file", () => {
  assert.deepEqual(parseArgs([]), {
    base: "http://127.0.0.1:8080",
    signIn: null,
    only: null,
    json: null,
  });
  assert.deepEqual(
    parseArgs([
      "http://127.0.0.1:8098/",
      "--sign-in",
      "vera@example.com:pass:word",
      "--only",
      "home,editor",
    ]),
    {
      base: "http://127.0.0.1:8098",
      signIn: { email: "vera@example.com", password: "pass:word" },
      only: ["home", "editor"],
      json: null,
    },
  );
  assert.deepEqual(parseArgs([], { APERTURE_A11Y_SIGN_IN: "a@b.c:x" }).signIn, {
    email: "a@b.c",
    password: "x",
  });
  assert.deepEqual(parseArgs(["--only", "home,nope"]), { error: "Unknown page: nope" });
  assert.deepEqual(parseArgs(["--sign-in", "nocolon"]), {
    error: "--sign-in takes email:password",
  });
  assert.deepEqual(parseArgs(["--loud"]), { error: "Unknown argument: --loud" });
});

test("an opened menu: opens on screen, uncovered, closes on Escape, focus goes back", () => {
  const good = {
    opened: true,
    onScreen: true,
    covered: null,
    closesOnEscape: true,
    focusBack: true,
  };
  assert.deepEqual(overlayFindings(good), []);
  assert.deepEqual(overlayFindings({ ...good, focusBack: null }), []);
  assert.deepEqual(overlayFindings({ opened: false }), ["does not open"]);
  assert.deepEqual(
    overlayFindings({ ...good, onScreen: false, covered: "aside.w-64", closesOnEscape: false }),
    ["opens partly off screen", "is covered by aside.w-64", "Escape does not close it"],
  );
  assert.deepEqual(overlayFindings({ ...good, stays: true }), [
    "stays open when Tab goes on past it",
  ]);
  assert.deepEqual(overlayFindings({ ...good, focusBack: false }), [
    "after Escape, focus does not go back to its button",
  ]);
});

test("every menu is on a page the audit opens, and names its sizes rightly", () => {
  const pages = new Set(PAGES.map((p) => p.name));
  const sizes = new Set(SIZES.map((s) => s.name));
  for (const o of OVERLAYS) {
    assert.ok(pages.has(o.page), `${o.name}: no page ${o.page}`);
    assert.ok(Boolean(o.open) !== Boolean(o.keys), `${o.name}: a button or a shortcut, not both`);
    for (const size of o.sizes ?? []) assert.ok(sizes.has(size), `${o.name}: no size ${size}`);
  }
});

test("the examples are opened for /proof's counts only on a server on this computer", () => {
  for (const base of ["http://127.0.0.1:8097", "http://localhost:8080", "http://[::1]:3000"])
    assert.equal(isLoopback(base), true, base);
  for (const base of ["https://aperturesais.grok.me", "http://10.0.0.2:8080", "not a url"])
    assert.equal(isLoopback(base), false, base);
  assert.ok(PAGES.find((page) => page.name === "proof")?.counts);
});
