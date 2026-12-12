import assert from "node:assert/strict";
import { test } from "node:test";
import {
  contrastRatio,
  MIN_GRAPHIC_CONTRAST,
  pageFindings,
  parseArgs,
  report,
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
  assert.deepEqual(pageFindings({ overflowX: 1 }), []);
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
  const noted = report([{ ...pass, note: "the demo button was covered" }]);
  assert.equal(noted.ok, true);
  assert.match(noted.text, /^– note: home · light · phone: the demo button was covered\n/);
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
