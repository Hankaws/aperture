/**
 * Per-user limits on the server functions that cost server time: a person
 * using the editor never meets one, a script calling one in a loop does.
 *
 * Counted twice: in memory on this server copy, which refuses a loop on one
 * copy without a round trip, then in the database every copy shares
 * (rate-limit-store.ts), so a loop spread across copies meets the same limit.
 * If the database cannot be reached the call goes on, held by this copy's own
 * count. Tests swap the shared count with `setSharedCount`.
 */

import { isRuntimeDatabaseUnavailable } from "../runtime-database.ts";

/** Calls per user per minute. Normal use, for scale: autosave is at most 24 a minute, the PR poll 2. */
export const LIMITS = {
  composer: 24,
  import: 6,
  publish: 6,
  review: 6,
  merge: 6,
  repos: 10,
  save: 60,
  /** A saved project read back whole: up to 2.5 MB each. */
  open: 60,
  /** What Settings keeps sealed, or checks with another server first: keys, tokens, addresses. */
  settings: 20,
  checks: 30,
  mcp: 30,
  /** Yes or no to an outside agent that asked first. */
  agentAnswers: 30,
  agentChecks: 20,
  tokens: 10,
  bot: 30,
  botAsk: 6,
  botChat: 12,
  /** Checkouts and billing pages: each one calls Polar. */
  billing: 10,
  /** What Settings shows of the plan and the team: two reads a visit, and two after each change. */
  usage: 60,
  /** Changes to a team: who is in it, as what, and its seats. */
  team: 20,
  /** Model lists from a custom endpoint. */
  models: 12,
  /** Replay runs from signed-out visitors, all together: they cost no model, only server time. */
  demo: 60,
  /** Pull requests shown as a card in a chat: each one is a page read from GitHub. */
  pullCards: 60,
  /** Checks of a public pull request, per person. */
  publicCheck: 6,
  /** The same from one address, signed out. It can be many people, such as an office. */
  publicCheckAddress: 20,
  /** The same from everyone signed out, together: they share one GitHub allowance. */
  publicCheckAll: 40,
  /** Pull requests the hosted check looks at for one account, from all its repositories. */
  hostedCheck: 30,
  /** Counts of what visitors do (event-counts.ts), from everyone together: no address is kept. */
  count: 300,
} as const;

export type LimitName = keyof typeof LIMITS;

const WHAT: Record<LimitName, string> = {
  composer: "Composer sends",
  import: "repository imports",
  publish: "sends to GitHub",
  review: "review posts",
  merge: "merges",
  repos: "repository lists",
  save: "saves",
  open: "projects opened",
  settings: "changes to Settings",
  checks: "CI checks",
  mcp: "MCP tool calls",
  agentAnswers: "answers to an agent",
  agentChecks: "checks from an agent",
  tokens: "new agent tokens",
  bot: "Bot page refreshes",
  botAsk: "asks to Aperture Bot",
  botChat: "messages to Aperture Bot",
  billing: "checkouts",
  usage: "looks at your plan",
  team: "changes to your team",
  models: "model lists",
  demo: "demo runs from signed-out visitors",
  pullCards: "pull request cards",
  publicCheck: "pull request checks",
  publicCheckAddress: "pull request checks",
  publicCheckAll: "pull request checks from signed-out visitors",
  hostedCheck: "pushes to check",
  count: "counts",
};

const WINDOW_MS = 60_000;
/** Past this many keys, ones idle for a whole window are dropped, so the map cannot grow without end. */
const PRUNE_AT = 5_000;

const hits = new Map<string, number[]>();

function prune(now: number) {
  for (const [key, times] of hits) {
    if (!times.some((t) => now - t < WINDOW_MS)) hits.delete(key);
  }
}

/** Counts one call for `key`; false when `max` calls already happened within `windowMs`. */
export function rateLimit(
  key: string,
  max: number = LIMITS.composer,
  windowMs = WINDOW_MS,
  now = Date.now(),
): boolean {
  if (hits.size > PRUNE_AT) prune(now);
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  return true;
}

/** A count every server copy shares: true when the call is let through (and counted). */
export type SharedCount = (
  key: string,
  max: number,
  windowMs: number,
  now: number,
) => Promise<boolean>;

// Undefined until first used: then the database's, unless a test set one (or null, for none).
let shared: SharedCount | null | undefined;

/** For tests: the shared count to use, or null for this copy's memory alone. */
export function setSharedCount(count: SharedCount | null): void {
  shared = count;
}

async function sharedCount(): Promise<SharedCount | null> {
  if (shared === undefined) shared = (await import("./rate-limit-store.ts")).countInDatabase;
  return shared;
}

/**
 * `rateLimit` across every server copy: this copy's count first, then the shared one. A shared
 * count that fails lets the call through; this copy's own count still holds.
 */
export async function withinLimit(
  key: string,
  max: number,
  windowMs = WINDOW_MS,
  now = Date.now(),
): Promise<boolean> {
  if (!rateLimit(key, max, windowMs, now)) return false;
  const count = await sharedCount();
  if (!count) return true;
  try {
    return await count(key, max, windowMs, now);
  } catch (error) {
    // Runtime database refusal is never a locally counted allowance. A
    // recovery target, failed catalog probe, or unverified connection must
    // not permit an external/model operation through the fail-open path.
    if (isRuntimeDatabaseUnavailable(error)) return false;
    // A deleted/deleting owner is an explicit rejection, not a DB outage.
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error.code === "PFD01" || error.code === "PFD02")
    )
      return false;
    console.warn("[rate-limit] shared count failed; counting on this copy only", error);
    return true;
  }
}

const OVER = "Too many ";
const tooMany = (what: string) => `${OVER}${what} in a minute. Wait a few seconds and try again.`;

/** The message to answer with when `userId` is over the limit for `name`, else null (and the call is counted). */
export async function overLimit(
  name: LimitName,
  userId: string,
  now = Date.now(),
): Promise<string | null> {
  if (await withinLimit(`${name}:${userId}`, LIMITS[name], WINDOW_MS, now)) return null;
  return tooMany(WHAT[name]);
}

/**
 * A signed-in person's calls per minute to one server copy, of every kind together. An editor
 * with a background job running asks about 35 times a minute, so many tabs fit in.
 */
export const ALL_CALLS = 600;

/**
 * `overLimit` for everything a signed-in person asks for, reads too. It is asked on every call
 * (`authMiddleware`), so it is counted on this copy alone and costs no trip to the database.
 */
export function overAllCalls(userId: string, now = Date.now()): string | null {
  return rateLimit(`all:${userId}`, ALL_CALLS, WINDOW_MS, now) ? null : tooMany("requests");
}

/** Whether a server function's error is `overLimit`'s: a refresh in the background can keep what it had and try again later. */
export function isOverLimit(error: string): boolean {
  return (
    error.startsWith(OVER) && error.endsWith(" in a minute. Wait a few seconds and try again.")
  );
}

/** For tests: how many keys are held. */
export function heldKeys(): number {
  return hits.size;
}
