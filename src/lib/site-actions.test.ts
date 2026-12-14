import { test } from "node:test";
import assert from "node:assert/strict";
import { SITE_PAGES, siteItems, type SiteContext } from "./site-actions.ts";

const context: SiteContext = {
  signedIn: true,
  showPricing: false,
  theme: "clay",
  accent: "theme",
  density: "compact",
};

test("with no query, every page comes first, then the actions", () => {
  const items = siteItems("", context);
  assert.deepEqual(
    items.slice(0, SITE_PAGES.length).map((item) => item.label),
    SITE_PAGES.map((item) => item.label),
  );
  const labels = items.map((item) => item.label);
  assert.ok(labels.includes("Check a pull request"));
  assert.ok(labels.includes("Theme: Light"));
  assert.ok(labels.includes("Density: Comfortable"));
  assert.ok(!labels.includes("Pricing"));
  assert.ok(
    siteItems("", { ...context, showPricing: true }).some((item) => item.label === "Pricing"),
  );
});

test("a pasted pull request link comes first, as its own check", () => {
  for (const pasted of [
    "https://github.com/Hankaws/aperture/pull/372/files",
    "Hankaws/aperture#372",
    "  github.com/Hankaws/aperture/pull/372  ",
  ]) {
    const [first] = siteItems(pasted, context);
    assert.deepEqual(first, {
      label: "Check Hankaws/aperture#372",
      hint: "Run the six checks on this pull request.",
      to: "/check",
      search: { pr: "Hankaws/aperture/372" },
    });
  }
  // Not a pull request: no check of one.
  assert.ok(!siteItems("Hankaws/aperture", context).some((item) => item.search));
});

test("every word of the query must match; the theme in use says so", () => {
  const dark = siteItems("theme dark", context).map((item) => item.label);
  assert.deepEqual(dark, [
    "Theme: Dark (cool)",
    "Theme: Dark (warm)",
    "Theme: Dark (high contrast)",
    "Theme: Light",
    "Theme: Match system",
  ]);
  const warm = siteItems("warm", context);
  assert.equal(warm.length, 1);
  assert.equal(warm[0]!.hint, "In use.");
  assert.deepEqual(warm[0]!.run, { kind: "theme", theme: "clay" });
  // An item whose label matches comes before those found by other words.
  assert.equal(siteItems("light", context)[0]!.label, "Theme: Light");
  assert.equal(siteItems("contrast", context)[0]!.label, "Theme: Dark (high contrast)");
  assert.deepEqual(siteItems("accessibility", context)[0]!.run, {
    kind: "theme",
    theme: "contrast",
  });
  // Found by its other words too.
  assert.ok(siteItems("spacing", context).every((item) => item.run?.kind === "density"));
  assert.deepEqual(siteItems("zzz nothing", context), []);
});

test("signed out, the chat and the editor say what is different", () => {
  const out = siteItems("", { ...context, signedIn: false });
  assert.equal(
    out.find((item) => item.label === "New chat with your bot")!.hint,
    "Sign in to keep your chats.",
  );
  assert.equal(
    out.find((item) => item.label === "Open the editor")!.hint,
    "Try the demo. No account needed.",
  );
});

test("accents are offered like themes, and the one in use says so", () => {
  const items = siteItems("accent", { ...context, accent: "green" });
  assert.deepEqual(
    items.map((item) => item.label),
    [
      "Accent: Theme's own",
      "Accent: Blue",
      "Accent: Green",
      "Accent: Violet",
      "Accent: Orange",
      "Accent: Pink",
    ],
  );
  assert.equal(items.find((item) => item.label === "Accent: Green")!.hint, "In use.");
  assert.deepEqual(siteItems("accent violet", context)[0]!.run, {
    kind: "accent",
    accent: "violet",
  });
  assert.ok(siteItems("highlight colour", context).some((item) => item.run?.kind === "accent"));
});
