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
  /** How it went in words, as the result's headline says it ("2 red, 1 to look at"). */
  said?: string;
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
    const { pr, title, verdict, said, at } = item as Record<string, unknown>;
    if (typeof pr !== "string" || !PR.test(pr)) continue;
    if (typeof verdict !== "string" || !VERDICTS.includes(verdict as Verdict)) continue;
    if (out.some((r) => r.pr === pr)) continue;
    out.push({
      pr,
      title: typeof title === "string" ? title.slice(0, 200) : "",
      verdict: verdict as Verdict,
      ...(typeof said === "string" && said ? { said: said.slice(0, 80) } : {}),
      at: typeof at === "string" ? at : "",
    });
  }
  return out.slice(0, MAX_RECENT);
}

/** `item` first, an older check of the same pull request dropped, at most MAX_RECENT. */
export function withRecent(list: readonly Recent[], item: Recent): Recent[] {
  return [item, ...list.filter((r) => r.pr !== item.pr)].slice(0, MAX_RECENT);
}

export type Since = {
  /** Better or worse by the checks, the same, or different without being either. */
  tone: "better" | "worse" | "same" | "changed";
  /** For the person who checked: "Since your last check yesterday: was 2 red, now nothing red." */
  text: string;
  /** For whoever they share it with, so not "your": "Was 2 red yesterday, now nothing red." */
  shared: string;
};

const RANK: Record<Verdict, number> = { clear: 0, look: 1, red: 2 };
const WORDS: Record<Verdict, string> = {
  red: "something red",
  look: "something to look at",
  clear: "nothing red",
};

function label(verdict: Verdict, said?: string): string {
  return said ? said.charAt(0).toLowerCase() + said.slice(1) : WORDS[verdict];
}

/** Red, then to-look-at, counted from a headline; null when it does not say. */
function counts(said?: string): [number, number] | null {
  if (!said) return null;
  const red = /(\d+) red/.exec(said);
  const look = /(\d+) to look at/.exec(said);
  if (!red && !look && !/^nothing red$/i.test(said)) return null;
  return [red ? Number(red[1]) : 0, look ? Number(look[1]) : 0];
}

/** "3 hours ago", from an ISO time; empty when the time cannot be read. */
export function ago(at: string, now: number): string {
  const then = Date.parse(at);
  if (Number.isNaN(then)) return "";
  const minutes = Math.floor((now - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return minutes === 1 ? "a minute ago" : `${minutes} minutes ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours === 1 ? "an hour ago" : `${hours} hours ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
}

/**
 * What changed since this browser last checked the same pull request ("was 2 red, now nothing
 * red"), or null when it had not checked it. Compared on what was kept: the verdict, the headline
 * when there is one, and the title.
 */
export function sinceLast(
  previous: Recent | undefined,
  now: { verdict: Verdict; said?: string; title: string },
  at: number,
): Since | null {
  if (!previous) return null;
  const when = ago(previous.at, at);
  const lead = when ? `Since your last check ${when}` : "Since your last check";
  const titled =
    previous.title && now.title && previous.title !== now.title ? " It has a new title too." : "";
  const was = label(previous.verdict, previous.said);
  const is = label(now.verdict, now.said);
  const same =
    previous.verdict === now.verdict && (!previous.said || !now.said || previous.said === now.said);
  if (same)
    return {
      tone: "same",
      text: `${when ? `Same as your last check ${when}` : "Same as your last check"}: ${is}.${titled}`,
      shared: `Same as ${when || "the last check"}: ${is}.`,
    };
  let tone: Since["tone"] = "changed";
  if (RANK[now.verdict] !== RANK[previous.verdict])
    tone = RANK[now.verdict] < RANK[previous.verdict] ? "better" : "worse";
  else {
    const a = counts(previous.said);
    const b = counts(now.said);
    if (a && b) {
      const before = a[0] * 1000 + a[1];
      const after = b[0] * 1000 + b[1];
      if (after !== before) tone = after < before ? "better" : "worse";
    }
  }
  return {
    tone,
    text: `${lead}: was ${was}, now ${is}.${titled}`,
    shared: `Was ${was}${when ? ` ${when}` : ""}, now ${is}.`,
  };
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
