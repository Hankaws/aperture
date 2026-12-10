import type { Proposal } from "./chat.ts";

/**
 * The Bot page's chat as this browser keeps it. What comes back from storage
 * was written by an older version of the page, or edited by hand: each entry
 * is checked, and what does not fit is left out rather than rendered.
 */

export type Sent = { number: number; url: string; at: string };
/** `at`: when the bot suggested it. `auto`: sent by the bot's rule, not a click. */
export type Card = Proposal & { sent?: Sent; dismissed?: boolean; at?: string; auto?: boolean };
export type Entry =
  | {
      id: string;
      role: "user";
      text: string;
      /** The names of the pictures and files it came with (`attachments.ts`); their contents are not kept. */
      files?: string[];
    }
  | {
      id: string;
      role: "assistant";
      text: string;
      looked?: string[];
      cards?: Card[];
      error?: boolean;
      /** A report on a task the chat sent: that task's id, so it is reported once. */
      report?: number;
    };

/**
 * The conversation taken back to one of the person's messages and said again as `text`: what came
 * after it goes, as an edited message does in Grok or ChatGPT. The message gets a new id, so a copy
 * that still has the old one does not merge it back. Null when there is no such message of theirs,
 * or nothing to say. Attachments are not kept (only their names were), so it goes without them.
 */
export function rewindTo(
  entries: Entry[],
  messageId: string,
  text: string,
  newId: string,
): Entry[] | null {
  const at = entries.findIndex((entry) => entry.id === messageId);
  const said = text.trim();
  if (at < 0 || entries[at]!.role !== "user" || !said) return null;
  return [...entries.slice(0, at), { id: newId, role: "user", text: said }];
}

/** How many messages rewinding to `messageId` drops: every one after it. */
export function droppedBy(entries: Entry[], messageId: string): number {
  const at = entries.findIndex((entry) => entry.id === messageId);
  return at < 0 ? 0 : entries.length - at - 1;
}

/** How many entries are kept per repository. */
export const KEEP = 40;

type Raw = Record<string, unknown>;
const isString = (v: unknown): v is string => typeof v === "string";
const isObject = (v: unknown): v is Raw => typeof v === "object" && v !== null;
const isCount = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0;

function savedCard(v: unknown): Card | null {
  if (!isObject(v) || !isString(v.task)) return null;
  const card: Card = { task: v.task };
  if (isCount(v.number)) card.number = v.number;
  if (isString(v.title)) card.title = v.title;
  const sent = v.sent;
  if (isObject(sent) && isCount(sent.number) && isString(sent.url) && isString(sent.at))
    card.sent = { number: sent.number, url: sent.url, at: sent.at };
  if (v.dismissed === true) card.dismissed = true;
  if (isString(v.at) && Number.isFinite(Date.parse(v.at))) card.at = v.at;
  if (v.auto === true && card.sent) card.auto = true;
  return card;
}

export function savedEntries(parsed: unknown): Entry[] {
  if (!Array.isArray(parsed)) return [];
  const out: Entry[] = [];
  for (const v of parsed) {
    if (!isObject(v) || !isString(v.id) || !isString(v.text)) continue;
    if (v.role === "user") {
      const entry: Entry = { id: v.id, role: "user", text: v.text };
      if (Array.isArray(v.files)) {
        const files = v.files
          .filter(isString)
          .slice(0, 6)
          .map((f) => f.slice(0, 120));
        if (files.length > 0) entry.files = files;
      }
      out.push(entry);
    } else if (v.role === "assistant") {
      const entry: Entry = { id: v.id, role: "assistant", text: v.text };
      if (Array.isArray(v.looked)) entry.looked = v.looked.filter(isString);
      if (Array.isArray(v.cards)) {
        const cards: Card[] = [];
        for (const c of v.cards) {
          const card = savedCard(c);
          if (card) cards.push(card);
        }
        entry.cards = cards;
      }
      if (v.error === true) entry.error = true;
      if (isCount(v.report)) entry.report = v.report;
      out.push(entry);
    }
  }
  return out.slice(-KEEP);
}

/** The last thing said in a conversation, as one plain line, for the roster. */
export function lastLineOf(entries: Entry[]): string {
  const last = entries.at(-1);
  if (!last) return "";
  const text = last.text
    .replace(/[`*_#>]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
  return last.role === "user" ? `You: ${text}` : text;
}

/** A conversation kept on the account is at most this big; the oldest entries go first. */
export const MAX_SAVED_CHARS = 200_000;

/** The newest entries whose JSON fits in `max` characters: each entry measured once. */
export function fitEntries(entries: Entry[], max = MAX_SAVED_CHARS): Entry[] {
  const kept = entries.slice(-KEEP);
  const sizes = kept.map((e) => JSON.stringify(e).length + 1);
  let total = 2 + sizes.reduce((a, b) => a + b, 0) - (kept.length > 0 ? 1 : 0);
  let start = 0;
  while (start < kept.length && total > max) total -= sizes[start++]!;
  return kept.slice(start);
}

/**
 * The account's copy of a conversation, then whatever was said in this
 * browser since it was opened (entries not in `opened`) that the account
 * does not have yet: the account's copy wins, and nothing just said is lost.
 */
export function mergeChats(kept: Entry[], local: Entry[], opened: Set<string>): Entry[] {
  const have = new Set(kept.map((e) => e.id));
  const fresh = local.filter((e) => !opened.has(e.id) && !have.has(e.id));
  return [...kept, ...fresh].slice(-KEEP);
}

const key = (repo: string) => `aperture-bot-chat:${repo}`;

/** Where a team bot's conversation is kept: by its id, not its repository. */
export const chatKey = (bot: { id: string }) => `bot:${bot.id}`;

/** The conversation, per repository and per browser: a convenience, so a failed read is an empty chat. */
export function loadChat(repo: string): Entry[] {
  try {
    const raw = window.localStorage.getItem(key(repo));
    return raw ? savedEntries(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

/** For the chat's error screen: a saved chat it cannot show is dropped. */
export function clearSavedChat(repo: string) {
  try {
    window.localStorage.removeItem(key(repo));
  } catch {
    // Blocked storage: there was nothing kept to clear.
  }
}

export function saveChat(repo: string, entries: Entry[]) {
  try {
    window.localStorage.setItem(key(repo), JSON.stringify(entries.slice(-KEEP)));
  } catch {
    // Full or blocked storage: the chat just is not kept.
  }
}
