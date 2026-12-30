/**
 * One title and description per page. Without them every tab, history entry
 * and search result reads "Aperture: open-source, deterministic checks for
 * AI agents' pull requests": the root route's. The root's Open Graph tags
 * are left alone.
 *
 * Titles read "<page> · Aperture", the page first so a row of tabs stays
 * readable. Kept in one table so a test can check that none repeat.
 */
import { PRICING_INTRO } from "./billing/plans.ts";
import { canonicalLink } from "./seo.ts";

export const SITE_NAME = "Aperture";

export type PageKey =
  | "about"
  | "app"
  | "editor"
  | "bot"
  | "chat"
  | "botCheck"
  | "check"
  | "scoreboard"
  | "docs"
  | "botAgents"
  | "benchmark"
  | "proof"
  | "changelog"
  | "pricing"
  | "pay"
  | "privacy"
  | "security"
  | "terms"
  | "login"
  | "settings"
  | "team"
  | "admin"
  | "notFound";

export const PAGES: Record<PageKey, { title: string; description: string }> = {
  about: {
    title: "About Aperture",
    description:
      "Why Aperture exists and who builds it. Witchayut Samnakhon builds Aperture in the open under the MIT license.",
  },
  app: {
    title: "Editor",
    description:
      "The Aperture editor. Plan a change, see it staged, and read five checks on it before you press Apply.",
  },
  editor: {
    title: "What the editor knows",
    description:
      "The TypeScript compiler runs in your browser tab: hints, references and problems, one key each. Nothing is sent anywhere.",
  },
  bot: {
    title: "Bot",
    description:
      "Ask the Aperture bot for a change on a GitHub issue. It opens a pull request only when no check is red.",
  },
  chat: {
    title: "Chat",
    description:
      "Your own bot, named by you: ask it anything, keep every chat, and nothing you say is posted anywhere.",
  },
  botCheck: {
    title: "Agent Check",
    description:
      "Run Aperture's checks on every pull request with one GitHub Action, with annotations on the lines that fail.",
  },
  check: {
    title: "Check a pull request",
    description:
      "Paste any public pull request. Deterministic checks say what the agent got wrong, including tests weakened to get a pass, and what could not be checked. No sign-in, nothing to install.",
  },
  scoreboard: {
    title: "Agent scoreboard",
    description:
      "How agents' pull requests held up in busy open-source projects: merged, reverted and fixed soon after, by Copilot, Claude, Claude Code and people, read from git history.",
  },
  docs: {
    title: "Docs",
    description:
      "A short overview of Aperture: deterministic checks for an agent's pull request, in the editor, with Agent Check on every pull request, and the bot.",
  },
  botAgents: {
    title: "Connect an agent",
    description:
      "Give your own coding agent Aperture's checks over MCP. Make a token, add one line to the agent, call check_change.",
  },
  benchmark: {
    title: "Benchmark",
    description:
      "How often Aperture's checks stop a bad edit, with the full list of what they caught and what they missed.",
  },
  proof: {
    title: "Proof",
    description:
      "How the Agent Check Action did on 137 real agent pull requests, including what it missed and what it flagged by mistake.",
  },
  changelog: { title: "Changelog", description: "What changed in Aperture, version by version." },
  pricing: {
    title: "Pricing",
    description: PRICING_INTRO,
  },
  pay: { title: "Checkout", description: "Polar checkout for Pro and Team on the hosted site." },
  privacy: {
    title: "Privacy",
    description: "What leaves your browser when you use Aperture, and what does not.",
  },
  security: {
    title: "Security",
    description: "How Aperture handles your code, your model keys and its checks.",
  },
  terms: {
    title: "Terms",
    description: "The rules for using Aperture, and what you agree to when you sign in.",
  },
  login: {
    title: "Sign in",
    description:
      "Sign in to Aperture to send to a model and save your project. The demo editor needs no account.",
  },
  settings: { title: "Settings", description: "Your plan, model keys, limits and agent tokens." },
  team: { title: "Team console", description: "A team's members, their roles, and its log." },
  admin: { title: "Administration", description: "Internal administration for Aperture staff." },
  notFound: {
    title: "Page not found",
    description:
      "There is no page at this address. Go to the Aperture home page or open the editor.",
  },
};

export function pageTitle(key: PageKey): string {
  return `${PAGES[key].title} · ${SITE_NAME}`;
}

/** Pages that search engines may list, with the one address each answers to. */
export const CANONICAL_PATH: Partial<Record<PageKey, string>> = {
  about: "/about",
  app: "/app",
  editor: "/editor",
  bot: "/bot",
  botCheck: "/bot?tab=check",
  botAgents: "/bot?tab=agents",
  check: "/check",
  scoreboard: "/scoreboard",
  docs: "/docs",
  benchmark: "/benchmark",
  proof: "/proof",
  changelog: "/changelog",
  pricing: "/pricing",
  privacy: "/privacy",
  security: "/security",
  terms: "/terms",
};

/** The `head()` of a route: its own title, description and canonical address. */
export function pageHead(key: PageKey) {
  const path = CANONICAL_PATH[key];
  return {
    meta: [{ title: pageTitle(key) }, { name: "description", content: PAGES[key].description }],
    links: path ? [canonicalLink(path)] : [],
  };
}
