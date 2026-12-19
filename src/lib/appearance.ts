/** `cursor` and `clay` are the cool and warm dark themes, `contrast` the high-contrast dark one; `system` follows the OS. */
export type EditorTheme = "cursor" | "clay" | "contrast" | "light" | "system";
/** The theme a page is drawn in: `system` resolved to light or dark. */
export type ResolvedTheme = Exclude<EditorTheme, "system">;
export type Density = "compact" | "comfortable";
/** The colour of links, focus rings and highlights; `theme` keeps the theme's own. */
export type Accent = "theme" | "blue" | "green" | "violet" | "orange" | "pink";

export const THEME_KEY = "aperture-theme";
export const DENSITY_KEY = "aperture-density";
export const ACCENT_KEY = "aperture-accent";

const THEMES: readonly EditorTheme[] = ["cursor", "clay", "contrast", "light", "system"];
export const ACCENTS: readonly Accent[] = ["theme", "blue", "green", "violet", "orange", "pink"];

/** The warm theme was first saved as `claude`; a stored `claude` is `clay` now. */
const LEGACY_THEMES: Readonly<Record<string, EditorTheme>> = { claude: "clay" };

export function parseTheme(value: string | null | undefined): EditorTheme {
  if (value && Object.hasOwn(LEGACY_THEMES, value)) return LEGACY_THEMES[value];
  return THEMES.includes(value as EditorTheme) ? (value as EditorTheme) : "cursor";
}

export function parseAccent(value: string | null | undefined): Accent {
  return ACCENTS.includes(value as Accent) ? (value as Accent) : "theme";
}

export function resolveTheme(theme: EditorTheme, prefersLight: boolean): ResolvedTheme {
  if (theme !== "system") return theme;
  return prefersLight ? "light" : "cursor";
}

/**
 * The same choice before React loads, inlined into the document head so the
 * first paint is already in the right theme and accent. Keep it in step with
 * `parseTheme`, `resolveTheme` and `parseAccent`.
 */
export const THEME_BOOT_SCRIPT =
  'try{var t=localStorage.getItem("aperture-theme");' +
  'if(t==="claude")t="clay";if(t==="system")t=matchMedia("(prefers-color-scheme: light)").matches?"light":"cursor";' +
  'if(t==="cursor"||t==="clay"||t==="contrast"||t==="light")document.documentElement.setAttribute("data-theme",t);' +
  'var d=localStorage.getItem("aperture-density");if(!d&&matchMedia("(pointer: coarse)").matches)d="comfortable";' +
  'if(d)document.documentElement.setAttribute("data-density",d);' +
  'var a=localStorage.getItem("aperture-accent");' +
  'if(a==="blue"||a==="green"||a==="violet"||a==="orange"||a==="pink")document.documentElement.setAttribute("data-accent",a);}catch(e){}';

export function readTheme(): EditorTheme {
  try {
    return parseTheme(localStorage.getItem(THEME_KEY));
  } catch {
    return "cursor";
  }
}

export function readAccent(): Accent {
  try {
    return parseAccent(localStorage.getItem(ACCENT_KEY));
  } catch {
    return "theme";
  }
}

/** The accent, drawn and kept. `theme` drops the attribute, so each theme's own accent shows. */
export function applyAccent(accent: Accent) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  if (accent === "theme") delete root.dataset.accent;
  else root.dataset.accent = accent;
  try {
    if (accent === "theme") localStorage.removeItem(ACCENT_KEY);
    else localStorage.setItem(ACCENT_KEY, accent);
  } catch {
    // quota
  }
}

/** The stored choice; with none, comfortable on a touch screen (bigger targets) and compact elsewhere. */
export function readDensity(): Density {
  try {
    const stored = localStorage.getItem(DENSITY_KEY);
    if (stored === "comfortable" || stored === "compact") return stored;
  } catch {
    // Storage blocked: fall through to the device's default.
  }
  return defaultDensity(
    typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches,
  );
}

export function defaultDensity(touch: boolean): Density {
  return touch ? "comfortable" : "compact";
}

/**
 * What each accent looks like in each theme, as styles.css draws it, for the swatches that pick
 * one. `theme` is each theme's own. appearance.test.ts holds these equal to the stylesheet.
 */
export const ACCENT_SWATCH: Readonly<Record<Accent, Readonly<Record<ResolvedTheme, string>>>> = {
  theme: { cursor: "#93c5fd", clay: "#e07a5f", contrast: "#a8d1ff", light: "#2563eb" },
  blue: { cursor: "#93c5fd", clay: "#93c5fd", contrast: "#a8d1ff", light: "#1d4ed8" },
  green: { cursor: "#86efac", clay: "#86efac", contrast: "#86efac", light: "#166534" },
  violet: { cursor: "#c4b5fd", clay: "#c4b5fd", contrast: "#d4c8ff", light: "#6d28d9" },
  orange: { cursor: "#fdba74", clay: "#fdba74", contrast: "#ffc58f", light: "#9a3412" },
  pink: { cursor: "#f9a8d4", clay: "#f9a8d4", contrast: "#ffb3dc", light: "#9d174d" },
};

/** The page background of each theme, for the browser's own bar (`<meta name="theme-color">`). */
export const BROWSER_BAR: Readonly<Record<ResolvedTheme, string>> = {
  cursor: "#09090b",
  clay: "#161412",
  contrast: "#000000",
  light: "#fafafa",
};

const LIGHT_QUERY = "(prefers-color-scheme: light)";
let stopFollowing: (() => void) | null = null;

function prefersLight(): boolean {
  return typeof matchMedia === "function" && matchMedia(LIGHT_QUERY).matches;
}

export function applyAppearance(theme: EditorTheme, density: Density) {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(theme, prefersLight());
  root.dataset.density = density;
  const color = document.querySelector('meta[name="theme-color"]');
  if (color) color.setAttribute("content", BROWSER_BAR[root.dataset.theme as ResolvedTheme]);
  // `system` keeps following the OS while the page is open.
  stopFollowing?.();
  stopFollowing = null;
  if (theme === "system" && typeof matchMedia === "function") {
    const query = matchMedia(LIGHT_QUERY);
    const follow = () => {
      root.dataset.theme = resolveTheme("system", query.matches);
      const color = document.querySelector('meta[name="theme-color"]');
      if (color) color.setAttribute("content", BROWSER_BAR[root.dataset.theme as ResolvedTheme]);
    };
    query.addEventListener("change", follow);
    stopFollowing = () => query.removeEventListener("change", follow);
  }
  try {
    localStorage.setItem(THEME_KEY, theme);
    localStorage.setItem(DENSITY_KEY, density);
  } catch {
    // quota
  }
}
