/**
 * The pull requests checked on /check in this browser, newest first, to open again in a tap. Kept
 * in this browser only (localStorage): the checks are of public pull requests, but which ones a
 * person looked at is theirs. What comes back from storage is checked, and what does not fit is
 * left out.
 */
// Relative imports, so node's test runner takes this file as it is.
import type { Verdict } from "./check-summary.ts";

export const RECENT_KEY = "aperture-recent-checks";
export const MAX_RECENT = 6;

export type Recent = {
  /** "owner/repo/12", as /check?pr= takes it. */
  pr: string;
  title: string;
  verdict: Verdict;
  /** When it was checked (ISO). */
  at: string;
};

const PR = /^[\w.-]+\/[\w.-]+\/\d+$/;
const VERDICTS: readonly Verdict[] = ["red", "look", "clear"];

export function parseRecent(raw: unknown): Recent[] {
  if (!Array.isArray(raw)) return [];
  const out: Recent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const { pr, title, verdict, at } = item as Record<string, unknown>;
    if (typeof pr !== "string" || !PR.test(pr)) continue;
    if (typeof verdict !== "string" || !VERDICTS.includes(verdict as Verdict)) continue;
    if (out.some((r) => r.pr === pr)) continue;
    out.push({
      pr,
      title: typeof title === "string" ? title.slice(0, 200) : "",
      verdict: verdict as Verdict,
      at: typeof at === "string" ? at : "",
    });
  }
  return out.slice(0, MAX_RECENT);
}

/** `item` first, an older check of the same pull request dropped, at most MAX_RECENT. */
export function withRecent(list: readonly Recent[], item: Recent): Recent[] {
  return [item, ...list.filter((r) => r.pr !== item.pr)].slice(0, MAX_RECENT);
}

/** "owner/repo#12" for "owner/repo/12". */
export function recentLabel(pr: string): string {
  const cut = pr.lastIndexOf("/");
  return `${pr.slice(0, cut)}#${pr.slice(cut + 1)}`;
}

export function readRecent(): Recent[] {
  try {
    return parseRecent(JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]"));
  } catch {
    return [];
  }
}

/** Keeps `item` and returns the list now kept; storage blocked, the list just does not last. */
export function keepRecent(item: Recent): Recent[] {
  const next = withRecent(readRecent(), item);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Blocked or full: shown for now, not kept.
  }
  return next;
}

export function clearRecent() {
  try {
    localStorage.removeItem(RECENT_KEY);
  } catch {
    // Nothing kept to clear.
  }
}
