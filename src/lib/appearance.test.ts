import assert from "node:assert/strict";
import { test } from "node:test";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { applyAppearance, defaultDensity, parseTheme, readTheme, resolveTheme, THEME_BOOT_SCRIPT } from "./appearance.ts";

test("themes: stored values parse, anything else is the default", () => {
  assert.equal(parseTheme("light"), "light");
  assert.equal(parseTheme("system"), "system");
  assert.equal(parseTheme("clay"), "clay");
  assert.equal(parseTheme("contrast"), "contrast");
  assert.equal(parseTheme("neon"), "cursor");
  assert.equal(parseTheme(null), "cursor");
});

test("system resolves to light or the cool dark theme; the others are themselves", () => {
  assert.equal(resolveTheme("system", true), "light");
  assert.equal(resolveTheme("system", false), "cursor");
  assert.equal(resolveTheme("clay", true), "clay");
  assert.equal(resolveTheme("light", false), "light");
});

/** Runs the inline head script the way a browser would, and reports the theme it set. */
function boot(stored: string | null, prefersLight: boolean): string | undefined {
  const attrs: Record<string, string> = {};
  vm.runInNewContext(THEME_BOOT_SCRIPT, {
    localStorage: { getItem: (key: string) => (key === "aperture-theme" ? stored : null) },
    matchMedia: () => ({ matches: prefersLight }),
    document: { documentElement: { setAttribute: (name: string, value: string) => (attrs[name] = value) } },
  });
  return attrs["data-theme"];
}

test("the head script picks the same theme as resolveTheme, before React loads", () => {
  for (const stored of ["cursor", "clay", "contrast", "light", "system"] as const) {
    for (const light of [true, false]) {
      assert.equal(boot(stored, light), resolveTheme(stored, light), `${stored}, prefers light: ${light}`);
    }
  }
  // Nothing stored, or something unknown: the stylesheet's default theme stands.
  assert.equal(boot(null, true), undefined);
  assert.equal(boot("<script>", false), undefined);
});

test("a theme saved as claude, before the rename, is clay: parsed, read from storage, booted and saved again", () => {
  assert.equal(parseTheme("claude"), "clay");
  assert.equal(resolveTheme(parseTheme("claude"), false), "clay");
  assert.equal(boot("claude", false), "clay");
  assert.equal(boot("claude", true), "clay", "even when the system prefers light");

  const store = new Map<string, string>([["aperture-theme", "claude"]]);
  const dataset: Record<string, string> = {};
  const globals = globalThis as Record<string, unknown>;
  const before = { localStorage: globals.localStorage, document: globals.document, matchMedia: globals.matchMedia };
  globals.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  globals.matchMedia = () => ({ matches: false });
  globals.document = { documentElement: { dataset }, querySelector: () => null };
  try {
    const theme = readTheme();
    assert.equal(theme, "clay");
    applyAppearance(theme, "compact");
    assert.equal(dataset.theme, "clay");
    assert.equal(store.get("aperture-theme"), "clay", "the old value is replaced");
  } finally {
    for (const [key, value] of Object.entries(before)) {
      if (value === undefined) delete globals[key];
      else globals[key] = value;
    }
  }
});

/** The density the head script sets, before React loads. */
function bootDensity(stored: string | null, touch: boolean): string | undefined {
  const attrs: Record<string, string> = {};
  vm.runInNewContext(THEME_BOOT_SCRIPT, {
    localStorage: { getItem: (key: string) => (key === "aperture-density" ? stored : null) },
    matchMedia: (query: string) => ({ matches: query.includes("coarse") ? touch : false }),
    document: { documentElement: { setAttribute: (name: string, value: string) => (attrs[name] = value) } },
  });
  return attrs["data-density"];
}

test("a touch screen starts comfortable unless a density was chosen, and the head script agrees", () => {
  assert.equal(defaultDensity(true), "comfortable");
  assert.equal(defaultDensity(false), "compact");
  assert.equal(bootDensity(null, true), "comfortable");
  assert.equal(bootDensity(null, false), undefined, "the stylesheet's compact default stands");
  assert.equal(bootDensity("compact", true), "compact", "a chosen density wins");
});

/** WCAG 2 contrast ratio of two `#rrggbb` colours. */
function ratio(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

/** The `--name: #hex` colours a theme's block in styles.css sets. */
function themeColors(theme: string): Record<string, string> {
  const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
  const start = css.indexOf(`html[data-theme="${theme}"] {`);
  assert.ok(start >= 0, `styles.css has no ${theme} block`);
  const block = css.slice(start, css.indexOf("\n}", start));
  return Object.fromEntries([...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/gi)].map((m) => [m[1]!, m[2]!]));
}

test("high contrast: text clears 7:1 on every surface, and borders 3:1", () => {
  const c = themeColors("contrast");
  const surfaces = ["color-bg", "color-surface", "color-elevated"];
  const text = ["color-fg", "color-muted", "color-subtle", "color-accent", "color-danger", "color-ok", "color-warn"];
  for (const surface of surfaces) {
    for (const ink of text) {
      const r = ratio(c[ink]!, c[surface]!);
      assert.ok(r >= 7, `${ink} on ${surface} is ${r.toFixed(2)}:1`);
    }
    const edge = ratio(c["color-border"]!, c[surface]!);
    assert.ok(edge >= 3, `border on ${surface} is ${edge.toFixed(2)}:1`);
  }
  // The editor's own text, on the editor.
  for (const ink of ["ed-fg", "ed-muted", "ed-subtle", "ed-gutter-fg", "ed-accent", "ed-danger", "ed-ok", "ed-warn"])
    assert.ok(ratio(c[ink]!, c["ed-bg"]!) >= 7, `${ink} on the editor`);
  // A primary button's label on the button.
  assert.ok(ratio(c["color-primary-fg"]!, c["color-primary"]!) >= 7);
});

