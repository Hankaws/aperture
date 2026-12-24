/**
 * The agent reads files with their keys and passwords as [redacted] (`redactSecrets`). This puts the
 * real values back into what it wrote from one, also where it moved a line, indented it or changed
 * what is beside the value.
 */
import { redactSecrets } from "../security/redact.ts";
import { changesIn, mergeThree } from "../workspace/merge3.ts";
import { MARK, matchPlaces, placesIn, readPage, type Page, type Place } from "./hidden-places.ts";

const MARKS = new RegExp(MARK, "g");

type Hidden = Place & { value: string };

/** The real text of each line the agent saw: a private key is one line there and many in the file. */
function realLines(shown: string, real: string): string[] | null {
  const out = shown.split("\n");
  const own = real.split("\n");
  if (own.length === out.length) return own;
  const changes = changesIn(shown, real);
  if (!changes) return null;
  for (const { start, end, lines } of changes) {
    if (end - start === 1 && lines.length > 0) out[start] = lines.join("\n");
    else if (end - start === lines.length) out.splice(start, lines.length, ...lines);
    else return null;
  }
  return out;
}

/** What each mark on one line stands for. */
function valuesOn(shown: string, real: string): string[] | null {
  const [first, ...parts] = shown.split(MARK) as [string, ...string[]];
  if (!real.startsWith(first)) return null;
  let from = first.length;
  const out: string[] = [];
  for (const [i, part] of parts.entries()) {
    const last = i === parts.length - 1;
    if (last ? !real.endsWith(part) : !part) return null;
    const to = last ? real.length - part.length : real.indexOf(part, from);
    if (to < from) return null;
    out.push(real.slice(from, to));
    from = to + part.length;
  }
  return out;
}

/** What every mark in `shown` stands for: itself, where the file says [redacted]. Null when that cannot be told. */
function valuesIn(shown: string, real: string): Hidden[] | null {
  const own = realLines(shown, real);
  if (!own) return null;
  const page = readPage(shown);
  const out: Hidden[] = [];
  for (const place of placesIn(page)) {
    const value = valuesOn(page.lines[place.line]!, own[place.line]!)?.[place.nth];
    if (value === undefined) return null;
    out.push({ ...place, value });
  }
  return out;
}

/** Which value of one name is at each of its places, undefined at a copy. Null when the text does not tell. */
function given(
  group: Hidden[],
  places: Place[],
  was: Page,
  now: Page,
): Array<Hidden | undefined> | null {
  const same = group.every(({ value }) => value === group[0]!.value);
  if (same && places.length <= group.length) return places.map((_, i) => group[i]);
  const told = matchPlaces(group, places, was, now);
  // With one value it does not matter which of the places are the copies.
  if (!told) return same ? places.map((_, i) => group[i]) : null;
  return told.map((i) => (i === null ? undefined : group[i]));
}

function byKey<T extends Place>(places: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const place of places) {
    const group = out.get(place.key);
    if (group) group.push(place);
    else out.set(place.key, [place]);
  }
  return out;
}

export type PutBack = {
  text: string;
  /** The values it no longer has, because the agent replaced them or took them out. */
  gone: string[];
  /** Whether it has a [redacted] where the agent copied a hidden value to a second place. */
  copied: boolean;
};

/**
 * `next`, which the agent wrote from what it saw of a file, with the real values back. Null when
 * that would lose one: it is gone, and there is a [redacted] that nothing in the file explains.
 */
export function putBack(path: string, real: string, next: string): PutBack | null {
  const shown = redactSecrets(real, path);
  const values = valuesIn(shown, real);
  if (!values) {
    const merged = mergeThree(shown, real, next);
    return merged.ok ? { text: merged.text, gone: [], copied: false } : null;
  }
  const [was, now] = [readPage(shown), readPage(next)];
  const places = byKey(placesIn(now));
  const found = new Map<string, string>();
  const left: Hidden[] = [];
  let copied = false;
  for (const [key, group] of byKey(values)) {
    const here = places.get(key) ?? [];
    places.delete(key);
    const told = given(group, here, was, now);
    if (!told) return null;
    for (const [i, { line, nth }] of here.entries()) {
      if (told[i]) found.set(`${line}:${nth}`, told[i].value);
      else copied = true;
    }
    // The file can say [redacted] itself: no value goes with that.
    const there = new Set(told);
    for (const hidden of group)
      if (!there.has(hidden) && !MARK.test(hidden.value)) left.push(hidden);
  }
  // A text that has its real values already has lost none of them.
  const has = left.length > 0 ? valuesIn(redactSecrets(next, path), next) : null;
  const gone = left.filter(
    ({ key, value }) => !has?.some((other) => other.key === key && other.value === value),
  );
  if (gone.length > 0 && places.size > 0) return null;
  // Under a new name, with nothing lost: a copy as well, where a value of its own would be hidden.
  const secret = ({ line }: Place) =>
    MARK.test(redactSecrets(now.lines[line]!.replace(MARKS, "a-value-of-its-own"), path));
  copied ||= [...places.values()].flat().some(secret);
  const text = now.lines.map((line, at) => {
    let nth = 0;
    return line.replace(MARKS, (mark) => found.get(`${at}:${nth++}`) ?? mark);
  });
  return { text: text.join("\n"), gone: gone.map(({ value }) => value), copied };
}
