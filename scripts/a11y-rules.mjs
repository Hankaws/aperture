/**
 * The rules `npm run audit:a11y` holds the site to, and how its findings are counted, kept apart
 * from the browser so they are tested as they are. What the browser reads (axe's results, the
 * sizes and colours on screen) comes in as plain data.
 */

/** The smallest text the site uses, as design-ui's `--text-xs`: 0.75rem. */
export const MIN_TEXT_PX = 12;
/** WCAG 1.4.11: icons and status dots that carry meaning need 3:1 against what is behind them. */
export const MIN_GRAPHIC_CONTRAST = 3;
/** axe's tags for WCAG 2.2 A and AA. */
export const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
/** What a screen reader finds its way by on a whole page, held to as well: one main part, headings in order. */
export const AXE_PAGE_RULES = [
  "landmark-one-main",
  "landmark-no-duplicate-main",
  "landmark-main-is-top-level",
  "page-has-heading-one",
  "heading-order",
];
/** WCAG 1.4.10: a page fits this width without scrolling sideways. A small phone, or a laptop at 400%. */
export const NARROW = 320;

/** Text that is small on purpose: the home page's pictures of the editor, and marks in the code. */
export const SMALL_TEXT_ALLOWED = [
  "[data-a11y-illustration]",
  ".cm-aperture-inlay",
  ".cm-aperture-diff-sign",
  ".cm-aperture-add-sign",
];

export const PAGES = [
  { name: "home", path: "/" },
  { name: "check", path: "/check" },
  // A result: a test site serves this one recorded, without GitHub (`public-check-sample.ts`).
  {
    name: "check-result",
    path: "/check?pr=example/harbor-api/pull/12",
    ready: "text=Fix pagination",
  },
  // The example result /check offers before anything is checked, opened.
  {
    name: "check-example",
    path: "/check",
    open: "[data-check-sample-toggle] > summary",
    ready: "[data-check-sample]",
  },
  { name: "chat", path: "/chat", signedIn: true },
  { name: "settings", path: "/settings?tab=appearance", signedIn: true },
  { name: "settings-models", path: "/settings?tab=models", signedIn: true },
  { name: "settings-plan", path: "/settings?tab=plan", signedIn: true },
  { name: "settings-limits", path: "/settings?tab=limits", signedIn: true },
  { name: "settings-agents", path: "/settings?tab=agents", signedIn: true },
  { name: "team", path: "/team", signedIn: true },
  { name: "login", path: "/login", signedOut: true },
  { name: "editor-tour", path: "/editor" },
  { name: "privacy", path: "/privacy" },
  { name: "terms", path: "/terms" },
  { name: "docs", path: "/docs" },
  { name: "pricing", path: "/pricing" },
  { name: "changelog", path: "/changelog" },
  // "Does the example help?" draws its chart once an example has been opened: on a server on this
  // computer the audit opens both examples first (`counts`), so the chart and its table are judged.
  { name: "proof", path: "/proof", counts: true },
  { name: "scoreboard", path: "/scoreboard" },
  { name: "benchmark", path: "/benchmark" },
  { name: "security", path: "/security" },
  { name: "editor", path: "/app", signedIn: true, demo: true },
  { name: "bots", path: "/bot", signedIn: true },
  { name: "bots-check", path: "/bot?tab=check", signedIn: true },
  { name: "bots-agents", path: "/bot?tab=agents", signedIn: true },
  // The Bots page as a visitor sees it, with the sample team bot to try.
  { name: "bots-visitor", path: "/bot", signedOut: true },
  // A team bot's chat needs GitHub; a test site serves one with a made-up bot instead.
  { name: "team-chat", path: "/test/team-chat", signedIn: true },
];

/** The phone's tabs under the editor: the code, or Composer, is on screen only while its tab is chosen. */
const CODE_TAB = 'nav.ide-dock button:has-text("Code")';
const COMPOSER_TAB = 'nav.ide-dock button:has-text("Composer")';

/**
 * Menus and dialogs, opened and checked on their own: what is inside them is held to the same
 * rules as a page, and each must be on screen, close on Escape, and (opened from a button) give
 * focus back to it. `open` is the button that opens it, or `keys` a shortcut; `shows` is the
 * menu itself. `sizes` limits it to the sizes where its button is on screen. `first` is a button
 * pressed before, when the page shows it: a new account meets its bot before the chat box. `at`
 * puts the editor's cursor in a line first (`line` is text in it, `column` where, or `end`), for menus that
 * open on the code under the cursor. `retryFor` presses again until it opens, for that long.
 * `leaves` marks a menu that closes when Tab goes on to what comes after it, instead of lying over it.
 */
export const OVERLAYS = [
  {
    page: "home",
    name: "search",
    keys: "Control+k",
    shows: "[data-site-search] [role=listbox]",
    leaves: true,
    sizes: ["desktop"],
  },
  {
    page: "home",
    name: "pages menu",
    open: "[data-site-pages] > button",
    shows: "[data-site-pages] > div",
    leaves: true,
    sizes: ["phone", "landscape"],
  },
  {
    page: "chat",
    name: "+ menu",
    first: "Start chatting",
    open: 'button[aria-label="Add files and more"]',
    shows: "[role=menu][aria-label='Add files and more']",
    leaves: true,
  },
  {
    page: "team-chat",
    name: "+ menu",
    open: 'button[aria-label="Add files and more"]',
    shows: "[role=menu][aria-label='Add files and more']",
    leaves: true,
  },
  {
    page: "chat",
    name: "account menu",
    open: "[data-user-button]",
    shows: "[data-user-menu]",
    leaves: true,
    sizes: ["desktop", "landscape"],
  },
  {
    page: "editor",
    name: "Open project menu",
    open: 'button[aria-label="Open project"]',
    shows: "#open-project-menu",
    leaves: true,
    sizes: ["desktop", "landscape"],
  },
  {
    page: "editor",
    name: "command palette",
    keys: "Control+p",
    shows: '[aria-label="Go to file, symbol or command"]',
  },
  {
    page: "editor",
    name: "find in file",
    pane: CODE_TAB,
    at: { line: "const tasks" },
    keys: "Control+f",
    shows: ".cm-search",
  },
  {
    page: "editor",
    name: "rename",
    pane: CODE_TAB,
    at: { line: "const tasks", column: 7 },
    keys: "F2",
    // The first F2 starts loading TypeScript; it opens once that is done.
    retryFor: 20000,
    shows: "[role=dialog][aria-label^=Rename]",
  },
  {
    page: "editor",
    name: "refactor menu",
    pane: CODE_TAB,
    at: { line: "return tasks.slice", end: true },
    keys: "Control+Shift+R",
    // Like rename, it waits for TypeScript, and offers refactors only where there are some.
    retryFor: 20000,
    shows: "[data-refactor-menu]",
  },
  // A phone has no F2: the Code actions button by the code offers the same, and opens the same boxes.
  {
    page: "editor",
    name: "Code actions menu",
    pane: CODE_TAB,
    open: "[data-code-actions]",
    shows: "[data-code-actions-menu]",
    sizes: ["phone"],
  },
  {
    page: "editor",
    name: "find from Code actions",
    pane: CODE_TAB,
    open: [
      "[data-code-actions]",
      '[data-code-actions-menu] [role=menuitem]:has-text("Find in file")',
    ],
    shows: ".cm-search",
    sizes: ["phone"],
  },
  {
    page: "editor",
    name: "command palette from Code actions",
    pane: CODE_TAB,
    open: [
      "[data-code-actions]",
      '[data-code-actions-menu] [role=menuitem]:has-text("Go to file")',
    ],
    shows: '[aria-label="Go to file, symbol or command"]',
    sizes: ["phone"],
  },
  {
    page: "editor",
    name: "rename from Code actions",
    pane: CODE_TAB,
    at: { line: "const tasks", column: 7 },
    open: ["[data-code-actions]", '[data-code-actions-menu] [role=menuitem]:has-text("Rename")'],
    retryFor: 20000,
    shows: "[role=dialog][aria-label^=Rename]",
    sizes: ["phone"],
  },
  {
    page: "editor",
    name: "refactor from Code actions",
    pane: CODE_TAB,
    at: { line: "return tasks.slice", end: true },
    open: ["[data-code-actions]", '[data-code-actions-menu] [role=menuitem]:has-text("Refactor")'],
    retryFor: 20000,
    shows: "[data-refactor-menu]",
    sizes: ["phone"],
  },
  // With code selected, the selection bar under it has the same menu, as a labelled chip. Last of
  // these: the selection it leaves hides the round button the ones above open.
  {
    page: "editor",
    name: "Code actions in the selection bar",
    pane: CODE_TAB,
    at: { line: "const tasks", column: 6, select: 5 },
    open: "[data-code-actions-chip]",
    shows: "[data-code-actions-menu]",
    sizes: ["phone"],
  },
  {
    page: "editor",
    name: "Composer mode",
    pane: COMPOSER_TAB,
    open: 'button[aria-label^="Mode:"]',
    shows: "[data-menu=mode]",
    leaves: true,
  },
  {
    page: "editor",
    name: "Composer + menu",
    pane: COMPOSER_TAB,
    open: 'button[aria-label="Add context, files and more"]',
    shows: "[data-menu=add]",
    leaves: true,
  },
];
export const THEMES = ["cursor", "light"];
export const SIZES = [
  { name: "desktop", width: 1280, height: 800 },
  { name: "phone", width: 375, height: 812 },
  { name: "landscape", width: 812, height: 375 },
];

/** WCAG relative luminance of an sRGB colour, 0 to 1. */
export function luminance([r, g, b]) {
  const channel = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio of two sRGB colours, 1 to 21. */
export function contrastRatio(a, b) {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/**
 * What one page, in one theme at one size, fails: the editor's "Try the demo" button out of reach,
 * axe's violations, text under the minimum, graphics under 3:1, and the page scrolling sideways.
 * Each finding is one line a person can act on; the same thing seen twice on a page is said once.
 */
export function pageFindings({
  axe = [],
  smallText = [],
  graphics = [],
  overflowX = 0,
  narrowX = 0,
  demo = null,
}) {
  const out = [];
  // The first thing a new person does in the editor: missing or covered at a size is a failure.
  if (demo) out.push(`"Try the demo" can't be clicked: ${demo}`);
  for (const violation of axe)
    for (const node of violation.nodes)
      out.push(`${violation.id}: ${node.target} (${node.summary || violation.help})`);
  for (const text of smallText)
    out.push(`text under ${MIN_TEXT_PX}px: ${text.px}px "${text.text}" (${text.where})`);
  for (const graphic of graphics)
    if (graphic.ratio < MIN_GRAPHIC_CONTRAST)
      out.push(
        `${graphic.kind} under ${MIN_GRAPHIC_CONTRAST}:1: ${graphic.ratio.toFixed(2)}:1 (${graphic.where})`,
      );
  if (overflowX > 1) out.push(`scrolls sideways by ${Math.round(overflowX)}px`);
  if (narrowX > 1) out.push(`scrolls sideways by ${Math.round(narrowX)}px at ${NARROW}px wide`);
  return [...new Set(out)];
}

/**
 * What an opened menu or dialog fails beyond its contents: not opening, sitting off screen or
 * under something else, staying open on Escape or once Tab has left it, or (opened from a button)
 * leaving focus nowhere.
 */
export function overlayFindings({
  opened,
  onScreen,
  covered,
  closesOnEscape,
  focusBack,
  stays = false,
}) {
  if (!opened) return ["does not open"];
  const out = [];
  if (!onScreen) out.push("opens partly off screen");
  if (covered) out.push(`is covered by ${covered}`);
  if (!closesOnEscape) out.push("Escape does not close it");
  else if (focusBack === false) out.push("after Escape, focus does not go back to its button");
  if (stays) out.push("stays open when Tab goes on past it");
  return out;
}

/** The report: each combination with findings, then a count. Nothing found says so. */
export function report(results) {
  const failed = results.filter((r) => r.findings.length);
  const skipped = results.filter((r) => r.skipped);
  const lines = [];
  for (const r of failed) {
    lines.push(`✗ ${r.page} · ${r.theme} · ${r.size}`);
    for (const finding of r.findings) lines.push(`    ${finding}`);
  }
  const checked = results.length - skipped.length;
  if (skipped.length)
    lines.push(
      `– skipped ${skipped.length}: ${[...new Set(skipped.map((r) => `${r.page} (${r.skipped})`))].join(", ")}`,
    );
  lines.push(
    failed.length
      ? `${failed.length} of ${checked} page views fail.`
      : `All ${checked} page views pass: WCAG 2.2 AA (axe), text ${MIN_TEXT_PX}px or more, icons and dots ${MIN_GRAPHIC_CONTRAST}:1 or more, no sideways scroll, menus on screen and closing on Escape.`,
  );
  return { text: lines.join("\n"), ok: failed.length === 0 };
}

/**
 * `audit:a11y [url] [--sign-in email:password] [--only page,page] [--json file]`. The sign-in can
 * also come from APERTURE_A11Y_SIGN_IN; without one, pages that need it are skipped and said so.
 */
/**
 * Whether the audit runs against a server on this computer (CI's included). Only there does it
 * open the examples to fill /proof's counts: a real site's counts are people's.
 */
export function isLoopback(base) {
  try {
    const host = new URL(base).hostname;
    return host === "localhost" || host === "[::1]" || /^127\./.test(host);
  } catch {
    return false;
  }
}

export function parseArgs(argv, env = {}) {
  const opts = { base: "http://127.0.0.1:8080", signIn: null, only: null, json: null };
  const signIn = env.APERTURE_A11Y_SIGN_IN;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--sign-in") opts.signIn = argv[++i] ?? null;
    else if (arg === "--only") opts.only = (argv[++i] ?? "").split(",").filter(Boolean);
    else if (arg === "--json") opts.json = argv[++i] ?? null;
    else if (/^https?:\/\//.test(arg)) opts.base = arg.replace(/\/$/, "");
    else return { error: `Unknown argument: ${arg}` };
  }
  const raw = opts.signIn ?? signIn ?? null;
  if (raw) {
    const cut = raw.indexOf(":");
    if (cut < 1) return { error: "--sign-in takes email:password" };
    opts.signIn = { email: raw.slice(0, cut), password: raw.slice(cut + 1) };
  }
  if (opts.only) {
    const known = new Set(PAGES.map((p) => p.name));
    const unknown = opts.only.filter((name) => !known.has(name));
    if (unknown.length) return { error: `Unknown page: ${unknown.join(", ")}` };
  }
  return opts;
}
