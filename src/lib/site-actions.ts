/**
 * What the site's ⌘K search offers: its pages, and things to do from anywhere: check a pull
 * request (paste its link), change the theme, the accent or the density, start a chat with your bot. Pure, so
 * the list and its order are tested without a page.
 */
import type { Accent, Density, EditorTheme } from "./appearance.ts";
import { paidPlansForSale } from "./billing/plans.ts";
import { parsePullLink, pullLinkPath } from "./github/pull-link.ts";

/** Something the search runs in the page instead of going somewhere. */
export type SiteRun =
  | { kind: "theme"; theme: EditorTheme }
  | { kind: "accent"; accent: Accent }
  | { kind: "density"; density: Density };

export type SiteItem = {
  label: string;
  hint: string;
  /** A route in the app, with its search, if any (`/check?pr=…`). */
  to?: string;
  search?: Record<string, string>;
  /** A link that is not a route (an anchor on the home page). */
  href?: string;
  run?: SiteRun;
  /** Words it is also found by, besides its label and hint. */
  also?: string;
};

export const SITE_PAGES: SiteItem[] = [
  { label: "Editor", hint: "Write and review code in the browser.", to: "/editor" },
  { label: "Docs", hint: "The editor, Agent Check, and the bot.", to: "/docs" },
  { label: "How it works", hint: "You ask. It waits.", href: "/#how" },
  { label: "Benchmark", hint: "What the checks caught, and what they missed.", to: "/benchmark" },
  { label: "Proof", hint: "How the Action did on 137 real pull requests.", to: "/proof" },
  { label: "Chat", hint: "Your own bot: ask it anything.", to: "/chat" },
  { label: "Bot", hint: "Ask the coding bot, watch it work.", to: "/bot" },
  {
    label: "Agent Check",
    hint: "The checks on every pull request, in the Bot.",
    href: "/bot?tab=check",
  },
  {
    label: "Agents",
    hint: "Give your agent the same checks, in the Bot.",
    href: "/bot?tab=agents",
  },
  { label: "Privacy", hint: "What leaves the browser.", to: "/privacy" },
  { label: "Security", hint: "How the checks and keys are handled.", to: "/security" },
  { label: "Changelog", hint: "What changed.", to: "/changelog" },
  { label: "Terms", hint: "The rules for using Aperture.", to: "/terms" },
];

/** The theme choices, as the search, the editor's palette and the phone menu name them. */
export const THEME_CHOICES: Array<{ id: EditorTheme; label: string; also?: string }> = [
  { id: "cursor", label: "Dark (cool)" },
  { id: "clay", label: "Dark (warm)" },
  { id: "contrast", label: "Dark (high contrast)", also: "accessibility a11y readable" },
  { id: "light", label: "Light" },
  { id: "system", label: "Match system" },
];

/** The accent choices, as the search and the editor's palette name them. */
export const ACCENT_CHOICES: Array<{ id: Accent; label: string }> = [
  { id: "theme", label: "Theme's own" },
  { id: "blue", label: "Blue" },
  { id: "green", label: "Green" },
  { id: "violet", label: "Violet" },
  { id: "orange", label: "Orange" },
  { id: "pink", label: "Pink" },
];

export type SiteContext = {
  signedIn: boolean;
  showPricing: boolean;
  theme: EditorTheme;
  accent: Accent;
  density: Density;
};

/** Everything the search offers, before a query narrows it. */
export function siteActions(context: SiteContext): SiteItem[] {
  return [
    {
      label: "Check a pull request",
      hint: "Paste its link here, or open the checker.",
      to: "/check",
      also: "github pr review",
    },
    {
      label: "New chat with your bot",
      hint: context.signedIn ? "Ask it anything." : "Sign in to keep your chats.",
      to: "/chat",
      also: "ask grok bot message",
    },
    ...THEME_CHOICES.map((theme): SiteItem => ({
      label: `Theme: ${theme.label}`,
      hint: theme.id === context.theme ? "In use." : "Change how every page looks.",
      run: { kind: "theme", theme: theme.id },
      also: `appearance color colour dark light mode${theme.also ? ` ${theme.also}` : ""}`,
    })),
    ...ACCENT_CHOICES.map((accent): SiteItem => ({
      label: `Accent: ${accent.label}`,
      hint:
        accent.id === context.accent
          ? "In use."
          : "The colour of links, focus rings and highlights.",
      run: { kind: "accent", accent: accent.id },
      also: "appearance color colour highlight",
    })),
    ...(["compact", "comfortable"] as const).map((density): SiteItem => ({
      label: `Density: ${density === "compact" ? "Compact" : "Comfortable"}`,
      hint:
        density === context.density
          ? "In use."
          : density === "compact"
            ? "More on screen."
            : "Bigger targets, for touch.",
      run: { kind: "density", density },
      also: "spacing size appearance",
    })),
  ];
}

/** What an empty search shows: the same links as the first page, nothing else. */
const FIRST_PAGE = [
  "Check a pull request",
  "Editor",
  "Chat",
  "Bot",
  "Pricing",
  "Benchmark",
  "Docs",
];

/**
 * The items for a query, in order. A pull request's link (or `owner/repo#12`) comes first, as its
 * own check; then every page and action whose words hold every word of the query. With no query,
 * only the first page's links, so the list is not every page and every theme. Items whose label
 * holds every word come before those found by their hint or other words.
 */
export function siteItems(query: string, context: SiteContext): SiteItem[] {
  const all: SiteItem[] = [
    ...SITE_PAGES,
    ...(context.showPricing
      ? [
          {
            label: "Pricing",
            hint: paidPlansForSale
              ? "Hobby is free. Pro is $12 a month. Team is $29 per seat."
              : "Hobby is free. Pro and Team are coming soon.",
            to: "/pricing",
          },
        ]
      : []),
    {
      label: "Open the editor",
      hint: context.signedIn ? "Go to your project." : "Try the demo. No account needed.",
      to: "/app",
    },
    ...siteActions(context),
  ];
  const trimmed = query.trim();
  if (!trimmed) {
    return FIRST_PAGE.flatMap((label) => {
      const item = all.find((one) => one.label === label);
      return item ? [item] : [];
    });
  }
  const pull = parsePullLink(trimmed);
  const found: SiteItem[] = pull
    ? [
        {
          label: `Check ${pull.owner}/${pull.repo}#${pull.number}`,
          hint: "Run the six checks on this pull request.",
          to: "/check",
          search: { pr: pullLinkPath(pull) },
        },
      ]
    : [];
  const words = trimmed.toLowerCase().split(/\s+/);
  const matches = all.filter((item) => {
    const text = `${item.label} ${item.hint} ${item.also ?? ""}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  // Those whose label holds every word first ("light" is Theme: Light before the dark ones).
  const inLabel = (item: SiteItem) =>
    words.every((word) => item.label.toLowerCase().includes(word));
  return [...found, ...matches.filter(inLabel), ...matches.filter((item) => !inLabel(item))];
}
