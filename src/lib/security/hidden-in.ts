/**
 * Where a text has the values that are hidden from a model (`redact.ts`), for when only a part of it
 * goes there: what is selected, what is around the cursor, what a message quotes. A password on its
 * own, or half of one, does not look like one. Its name does, and that stands beside it in the text.
 */
import { MARK, redactSecrets } from "./redact.ts";

const MARKS = new RegExp(MARK, "g");

/** One value: from where to where it is, and what is said in its place. */
export type HiddenValue = { from: number; to: number; mark: string };

/** Which part of a line each mark on it stands for. Null when the rest is not that line's. */
export function valuesOn(shown: string, real: string): HiddenValue[] | null {
  const marks = shown.match(MARKS) ?? [];
  const [first, ...parts] = shown.split(MARK) as [string, ...string[]];
  if (!real.startsWith(first)) return null;
  let from = first.length;
  const out: HiddenValue[] = [];
  for (const [i, part] of parts.entries()) {
    const last = i === parts.length - 1;
    if (last ? !real.endsWith(part) : !part) return null;
    const to = last ? real.length - part.length : real.indexOf(part, from);
    if (to < from) return null;
    out.push({ from, to, mark: marks[i]! });
    from = to + part.length;
  }
  return out;
}

/** Every value that is hidden in a text, in order. A private key is one, over all its lines. */
export function hiddenIn(text: string, path?: string): HiddenValue[] {
  const shown = redactSecrets(text, path, { keepLines: true });
  if (shown === text) return [];
  const own = text.split("\n");
  const out: HiddenValue[] = [];
  let start = 0;
  for (const [i, line] of shown.split("\n").entries()) {
    const real = own[i]!;
    const end = start + real.length;
    const values = line === real ? null : valuesOn(line, real);
    const before = out.at(-1);
    if (values?.length) {
      for (const { from, to, mark } of values)
        out.push({ from: start + from, to: start + to, mark });
    } else if (line !== real && before?.to === start - 1 && real.endsWith(line)) {
      before.to = end - line.length;
      before.mark += "\n";
    } else if (line !== real) out.push({ from: start, to: end, mark: "[redacted]" });
    start = end + 1;
  }
  return out;
}

/** The same with each mark on one line, for a text whose line numbers nobody needs. */
export const onOneLine = (hidden: HiddenValue[]): HiddenValue[] =>
  hidden.map((value) => ({ ...value, mark: value.mark.trimEnd() }));

/** A part of a text without what is hidden in the whole of it. */
export function shownPart(
  text: string,
  hidden: HiddenValue[],
  { from = 0, to = text.length }: { from?: number; to?: number } = {},
): string {
  const parts: string[] = [];
  let at = from;
  for (const value of hidden) {
    if (value.to <= at || value.from >= to) continue;
    parts.push(text.slice(at, Math.max(at, value.from)), value.mark);
    at = value.to;
  }
  return parts.join("") + text.slice(at, Math.max(at, to));
}

/** Stands for the rest of a word that is being typed. */
const THE_REST = "a1b2c3d4";

/**
 * What is before and after the cursor. Null where that is in a hidden value, at the end of one, or
 * where one is being typed: its first letters are too few to tell, so it is looked at as if it went on.
 */
export function aroundCursor(
  text: string,
  at: number,
  path?: string,
): { before: string; after: string } | null {
  const hidden = onOneLine(hiddenIn(text, path));
  if (hidden.some(({ from, to }) => from < at && at <= to)) return null;
  const typed = hiddenIn(text.slice(0, at) + THE_REST + text.slice(at), path);
  if (typed.some(({ from, to }) => from <= at && at < to)) return null;
  return {
    before: shownPart(text, hidden, { to: at }),
    after: shownPart(text, hidden, { from: at }),
  };
}

/** For messages about a text: they quote what is wrong as it stands there, as TypeScript does. */
export function withoutQuoted(text: string, path?: string): (message: string) => string {
  const quoted = hiddenIn(text, path).map(({ from, to }) => `"${text.slice(from, to)}"`);
  return (message) =>
    quoted.reduce((said, value) => said.replaceAll(value, '"[redacted]"'), message);
}
