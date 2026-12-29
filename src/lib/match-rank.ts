/**
 * How well a file or a command answers what was typed, for the lists that are searched while
 * typing: Ctrl+P and the @ menu. Every word typed has to be found. Pure, so the order is tested
 * without a page.
 */

/** From here on, the letters typed are only somewhere in the text, in this order. */
export const LOOSE = 5;

/** `needle`'s letters are in `text`, in this order, with others between them. */
function inOrder(needle: string, text: string): boolean {
  let at = 0;
  for (const letter of needle) {
    at = text.indexOf(letter, at) + 1;
    if (at === 0) return false;
  }
  return true;
}

/** `word` begins a part of the name: `shell` in `app-shell.tsx` and in `appShell.ts`. */
function beginsPart(word: string, name: string): boolean {
  const lower = name.toLowerCase();
  for (let at = lower.indexOf(word); at >= 0; at = lower.indexOf(word, at + 1)) {
    const before = name.charAt(at - 1);
    if (!/[\p{L}\p{N}]/u.test(before)) return true;
    if (/\p{Lu}/u.test(name.charAt(at)) && !/\p{Lu}/u.test(before)) return true;
  }
  return false;
}

function wordRank(word: string, text: string): number | null {
  const path = text.toLowerCase();
  const own = text.slice(text.lastIndexOf("/") + 1);
  const name = own.toLowerCase();
  if (path === word || path.endsWith(`/${word}`) || name.replace(/(.)\.[^.]*$/, "$1") === word)
    return 0;
  if (name.startsWith(word)) return 1;
  if (beginsPart(word, own)) return 2;
  if (name.includes(word)) return 3;
  if (path.includes(word)) return 4;
  if (inOrder(word, name)) return LOOSE;
  return inOrder(word, path) ? LOOSE + 1 : null;
}

/**
 * Lower is better, null is no match. What a path's own name holds counts more than its folders:
 * for `store`, `src/lib/store.ts` comes before `src/store/cart/total.ts`.
 */
export function matchRank(query: string, text: string): number | null {
  let worst = 0;
  for (const word of query.toLowerCase().split(/\s+/)) {
    const rank = word ? wordRank(word, text) : 0;
    if (rank === null) return null;
    worst = Math.max(worst, rank);
  }
  return worst;
}

/**
 * The items that match, best first; of two equally good ones, the shorter. `also` gives more words
 * that an item is found by.
 */
export function bestMatches<T>(
  query: string,
  items: readonly T[],
  textOf: (item: T) => string,
  also?: (item: T) => string | undefined,
): Array<{ item: T; rank: number }> {
  const found: Array<{ item: T; rank: number }> = [];
  for (const item of items) {
    const rank = matchRank(query, [textOf(item), also?.(item)].filter(Boolean).join(" "));
    if (rank !== null) found.push({ item, rank });
  }
  if (!query.trim()) return found;
  return found.sort((a, b) => a.rank - b.rank || textOf(a.item).length - textOf(b.item).length);
}
