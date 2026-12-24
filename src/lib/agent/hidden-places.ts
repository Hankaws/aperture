/**
 * Which hidden value belongs at which [redacted] in a text the agent wrote. A value is told by its
 * name and by the block it stands in, so it stays with them when the agent moves the block, indents
 * it or changes other lines of it. A block with a new name, in the place of one that is gone, is
 * that one renamed. Where nothing tells, nothing is guessed: a password in the wrong place is worse
 * than an edit that waits.
 */

/** What the agent sees in place of a value. */
export const MARK = /\[redacted(?: private key)?\]/;
/** What names a value: `password: "`, `DB_PASSWORD=`, `"secret": '`. In an address (`?key=`) it is another name. */
const NAME = /[?&/#%@]?[\w$-]+["'`]?\s*[:=]\s*["'`]?\s*$/;

/** A text by its lines. */
export type Page = {
  lines: string[];
  /** Each line whatever its indent, and with or without the comma that a line after it asks for. */
  bare: string[];
  /** How far in each line starts, -1 for an empty one. */
  depth: number[];
  /** The blocks each line stands in, by their indents, outermost first. */
  blocks: string[];
};

/** A mark: on which line, which one of that line's, and what tells its value from others. */
export type Place = {
  line: number;
  nth: number;
  /** Its name and the character after it, or the whole line where it has no name. */
  key: string;
  name: string;
  /** The line its name is on, and what is before the name there. */
  top: number;
  head: string;
};

const bare = (text: string) => text.replace(/\s+/g, "").replace(/[,;]$/, "");
/** `port: 3000,` or a comment: it opens no block, and ends none where it is badly indented. */
const isEntry = (line: string) =>
  /^\s*(?:\/\/|\/?\*|#|--)[^{[(]*$/.test(line) ||
  (/[,;]\s*$/.test(line) && !/^\s*[)}\]]/.test(line));

export function readPage(text: string): Page {
  const lines = text.split("\n");
  const page: Page = { lines, bare: lines.map(bare), depth: [], blocks: [] };
  const open: Array<{ depth: number; path: string }> = [];
  for (const [i, line] of lines.entries()) {
    const depth = line.search(/\S/);
    const opens = !isEntry(line);
    while (depth >= 0 && opens && open.length > 0 && open.at(-1)!.depth >= depth) open.pop();
    const path = open.filter((one) => one.depth < depth).at(-1)?.path ?? "";
    if (opens && /[^)}\],;]/.test(page.bare[i]!))
      open.push({ depth, path: `${path}\n${page.bare[i]}` });
    page.depth.push(depth);
    page.blocks.push(path);
  }
  return page;
}

/** Every mark, told by the name before it, also when that ends the line above. Without a name, by its whole line. */
export function placesIn({ lines }: Page): Place[] {
  return lines.flatMap((text, line) => {
    const parts = text.split(MARK);
    const above = `${lines[line - 1] ?? ""}\n`;
    return parts.slice(1).map((after, nth) => {
      const lead = nth === 0 && !/\w/.test(parts[0]!) ? above : "";
      const before = lead + parts.slice(0, nth + 1).join("[]");
      const name = NAME.exec(before.slice(-200))?.[0] ?? "";
      const whole = /\w/.test(parts.join("")) ? text : above + text;
      return {
        line,
        nth,
        key: bare(name ? `${name}[]${/^[^\s,;)}\]]?/.exec(after)![0]}` : whole),
        name: bare(name).replace(/["'`]$/, ""),
        top: name && lead ? line - 1 : line,
        head: name ? bare(before.slice(0, -name.length)) : "",
      };
    });
  });
}

/** The blocks a place stands in, and the lines above it in its own since the last such name. */
type Around = { blocks: string; own: string[] };

function around(page: Page, { name, top, head }: Pick<Place, "name" | "top" | "head">): Around {
  // `dev: { host: "a", password: "` is a block on one line.
  if (/\w/.test(head)) {
    const start = /^.*?[{[(]/.exec(head)?.[0] ?? head;
    const own = head.slice(start.length).split(/[,;]/);
    return { blocks: `${page.blocks[top]}\n${start}`, own: own.filter((part) => /\w/.test(part)) };
  }
  const depth = page.depth[top]!;
  const own: string[] = [];
  for (let at = top - 1; at >= 0; at -= 1) {
    const [here, line] = [page.depth[at]!, page.bare[at]!];
    if ((name && line.includes(name)) || (here >= 0 && here < depth && !isEntry(page.lines[at]!)))
      break;
    if (here === depth && /\w/.test(line)) own.push(line);
  }
  return { blocks: page.blocks[top]!, own };
}

/** The blocks where a name stands with something else than a hidden value. */
function shownIn(page: Page, name: string): string[] {
  return page.lines.flatMap((line, top) => {
    const at = name ? page.bare[top]!.indexOf(name) : -1;
    if (at < 0 || MARK.test(line)) return [];
    return [around(page, { name, top, head: page.bare[top]!.slice(0, at) }).blocks];
  });
}

/** Where each key is that is there once. */
function once<T>(keys: Array<T | undefined>): Map<T, number> {
  const out = new Map<T, number>();
  for (const [i, key] of keys.entries()) if (key !== undefined) out.set(key, out.has(key) ? -1 : i);
  return new Map([...out].filter(([, i]) => i >= 0));
}

/**
 * Which of the values of one name each of its places holds, by their numbers. None at a copy: a
 * place that the file did not have. Null when the text does not tell.
 */
export function matchPlaces(
  values: Place[],
  places: Place[],
  was: Page,
  now: Page,
): Array<number | null> | null {
  const before = values.map((value) => around(was, value));
  const after = places.map((place) => around(now, place));
  const left = new Set(values.keys());
  const out: Array<number | null | undefined> = places.map(() => undefined);
  const tell = (place: number, value: number) => {
    out[place] = left.delete(value) ? value : null;
  };

  // The same block, wherever it is now: with the same lines above the value, or with this value alone.
  const whole = ({ blocks, own }: Around) =>
    own.length > 0 ? [blocks, ...own].join("\n") : undefined;
  const wholes = once(before.map(whole));
  for (const [key, i] of once(after.map(whole))) if (wholes.has(key)) tell(i, wholes.get(key)!);
  const alone = once(before.map(({ blocks }) => blocks));
  for (const [i, { blocks }] of after.entries())
    if (alone.has(blocks) && out[i] === undefined) tell(i, alone.get(blocks)!);

  // A block with another name and a line that was above this value only, or one such entry of a list.
  const known = new Set(before.map(({ blocks }) => blocks));
  const above = new Map<string, number[]>();
  for (const [i, { own }] of before.entries())
    for (const line of new Set(own)) above.set(line, [...(above.get(line) ?? []), i]);
  const claims = after.map(({ blocks, own }, i) => {
    const single = own.flatMap((line) => (above.get(line)?.length === 1 ? above.get(line)! : []));
    const [value, ...more] = new Set(single);
    if (value === undefined || more.length > 0 || out[i] !== undefined) return undefined;
    return known.has(blocks) && before[value]!.blocks !== blocks ? undefined : value;
  });
  for (const [value, i] of once(claims)) if (left.has(value)) tell(i, value);

  /** Tells what is left in order, where between two that are told there are as many as before. */
  const inOrder = (
    all: number[],
    spots: number[],
    alike: (value: number, spot: number) => boolean,
  ) => {
    let from = 0;
    let free: number[] = [];
    for (const spot of [...spots, null]) {
      const told = spot === null ? all.length : out[spot];
      if (spot !== null && told === undefined) free.push(spot);
      if (told === undefined || told === null) continue;
      const to = spot === null ? told : all.indexOf(told);
      const could = all.slice(from, to).filter((value) => left.has(value));
      if (could.length === free.length && could.every((value, i) => alike(value, free[i]!)))
        for (const [i, value] of could.entries()) tell(free[i]!, value);
      from = to + 1;
      free = [];
    }
  };

  // One of several in its block, such as the entries of a list. Not if a value there is replaced,
  // or with a line above it that was above another.
  const { name } = values[0]!;
  const fits = (value: number, spot: number) =>
    after[spot]!.own.every((line) => above.get(line)?.includes(value) ?? true);
  const [shown, shownNow] = [shownIn(was, name), shownIn(now, name)];
  const count = (all: string[], block: string) => all.filter((one) => one === block).length;
  for (const block of known) {
    if (alone.has(block) || count(shownNow, block) > count(shown, block)) continue;
    const at = (all: Around[]) => all.flatMap(({ blocks }, i) => (blocks === block ? [i] : []));
    inOrder(at(before), at(after), fits);
  }

  // A block that is still there without its value: the agent replaced it or took it out.
  const empty: Array<[value: number, line: number]> = [];
  for (const [block, value] of alone) {
    if (!block || !left.has(value)) continue;
    const at = now.bare.findIndex((line, i) => `${now.blocks[i]}\n${line}`.startsWith(block));
    if (at >= 0 && left.delete(value)) empty.push([value, at]);
  }

  // A block with another name and the same lines above the value, in the place of one that is gone.
  if (shownNow.every((block) => known.has(block) || shown.includes(block)))
    inOrder(
      [...values.keys()],
      [...places.keys()].filter((i) => !known.has(after[i]!.blocks) || out[i] !== undefined),
      (value, spot) =>
        before[value]!.own.join("\n") === after[spot]!.own.join("\n") &&
        empty.every(([other, line]) => other < value === line < places[spot]!.line),
    );

  if (left.size > 0 && out.includes(undefined)) return null;
  return out.map((value) => value ?? null);
}
