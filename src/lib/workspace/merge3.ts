/**
 * A line-based three-way merge: a change made against `base` (theirs), carried
 * onto the file as it is now (ours). A background run edits a snapshot, and a
 * staged change waits for Apply; by then the person may have changed the same
 * file. Changes to different lines both survive. Changes to the same lines are
 * a conflict and nothing is guessed.
 */

/** Up to this many line pairs comparing them all is quick. Past it `shortest` is tried first. */
export const FEW_CELLS = 40_000;
/** Past this many line pairs the table is too large. */
const MAX_CELLS = 4_000_000;
/** Past this many lines added and removed `shortest` gives up. */
const MAX_STEPS = 1_000;

/** Lines [start, end) of a text, from 0, replaced by `lines`. */
export type Hunk = { start: number; end: number; lines: string[] };
/** Two equal lines, by their place on either side. */
type Pair = [number, number];

/** The most lines both have in order, by comparing every line with every other. */
function table(a: string[], b: string[]): Pair[] {
  const cols = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * cols);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * cols + j] =
        a[i] === b[j]
          ? lcs[(i + 1) * cols + j + 1]! + 1
          : Math.max(lcs[(i + 1) * cols + j]!, lcs[i * cols + j + 1]!);
    }
  }
  const pairs: Pair[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) pairs.push([i++, j++]);
    else if (lcs[i * cols + j + 1]! >= lcs[(i + 1) * cols + j]!) j += 1;
    else i += 1;
  }
  return pairs;
}

/**
 * The same for a long file whose changes lie far apart, by the shortest list of
 * changes (Myers): its cost grows with what changed, not with the file. Null
 * past MAX_STEPS of them.
 */
function shortest(a: string[], b: string[]): Pair[] | null {
  const most = Math.min(a.length + b.length, MAX_STEPS);
  const mid = most + 1;
  /** How far into `a` each diagonal got. */
  const far = new Int32Array(2 * mid + 1);
  const steps: Int32Array[] = [];
  for (let d = 0; d <= most; d++) {
    steps.push(far.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && far[mid + k - 1]! < far[mid + k + 1]!);
      let x = down ? far[mid + k + 1]! : far[mid + k - 1]! + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x += 1;
      far[mid + k] = x;
      if (x >= a.length && x - k >= b.length) return walkBack(steps, a.length, b.length);
    }
  }
  return null;
}

/** The lines `shortest` matched, from the end: `steps` holds how far each diagonal got before every step. */
function walkBack(steps: Int32Array[], n: number, m: number): Pair[] {
  const pairs: Pair[] = [];
  let x = n;
  let y = m;
  for (let d = steps.length - 1; d >= 0; d--) {
    const far = (k: number) => steps[d]![k + d + 1]!;
    const k = x - y;
    const from = k === -d || (k !== d && far(k - 1) < far(k + 1)) ? k + 1 : k - 1;
    const before = far(from);
    while (x > before && y > before - from) pairs.push([--x, --y]);
    x = before;
    y = before - from;
  }
  return pairs.reverse();
}

/** Which lines of `a` are which of `b`, in order. Null for long texts with too little in common to say. */
export function sameLines(a: string[], b: string[]): Pair[] | null {
  const cells = (a.length + 1) * (b.length + 1);
  const quick = cells > FEW_CELLS ? shortest(a, b) : null;
  return quick ?? (cells > MAX_CELLS ? null : table(a, b));
}

/** How many lines two texts share at the start, and after those at the end. */
function shared(a: string[], b: string[]): [number, number] {
  const most = Math.min(a.length, b.length);
  let head = 0;
  while (head < most && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < most - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return [head, tail];
}

/** The hunks that turn `base` into `next`: base lines [start, end) become `lines`. */
function hunks(base: string[], next: string[]): Hunk[] | null {
  // Common head and tail first: most edits are small, and the table shrinks to the middle.
  const [head, tail] = shared(base, next);
  const a = base.slice(head, base.length - tail);
  const b = next.slice(head, next.length - tail);
  const pairs = sameLines(a, b);
  if (!pairs) return null;
  const out: Hunk[] = [];
  let i = 0;
  let j = 0;
  for (const [x, y] of [...pairs, [a.length, b.length] as Pair]) {
    if (x > i || y > j) out.push({ start: head + i, end: head + x, lines: b.slice(j, y) });
    i = x + 1;
    j = y + 1;
  }
  return out;
}

/**
 * Lines rewritten in place, one hunk each: typing on the line next to a change is
 * no change to the same line. An insert by the other side between two of them keeps
 * those together, since where it belongs would be a guess.
 */
function byLine(changes: Hunk[], other: Hunk[]): Hunk[] {
  const inserts = new Set(
    other.filter((hunk) => hunk.start === hunk.end).map((hunk) => hunk.start),
  );
  return changes.flatMap((hunk) => {
    const { start, end, lines } = hunk;
    if (lines.length !== end - start) return hunk;
    const out: Hunk[] = [];
    for (let from = start, to = start + 1; to <= end; to++) {
      if (to < end && inserts.has(to)) continue;
      out.push({ start: from, end: to, lines: lines.slice(from - start, to - start) });
      from = to;
    }
    return out;
  });
}

/** Base lines [start, end) as one side has them. */
function written(base: string[], changes: Hunk[], start: number, end: number): string[] {
  const out: string[][] = [];
  let at = start;
  for (const hunk of changes) {
    out.push(base.slice(at, hunk.start), hunk.lines);
    at = hunk.end;
  }
  out.push(base.slice(at, end));
  return out.flat();
}

/** What `next` changes in `base`, a small thing to keep beside it. Null when too much differs to tell. */
export function changesIn(base: string, next: string): Hunk[] | null {
  return hunks(base.split("\n"), next.split("\n"));
}

/** `base` with the changes `changesIn` found. */
export function withChanges(base: string, changes: Hunk[]): string {
  const lines = base.split("\n");
  return written(lines, changes, 0, lines.length).join("\n");
}

/** Lines both sides changed, each its own way. */
export type Clash = {
  /** Where they start in the file as it is now, from 1. */
  line: number;
  ours: string[];
  theirs: string[];
};

export type Merged = {
  /** Empty when the changes of both sides fit together. */
  clashes: Clash[];
  /** What both sides changed, with the lines `pick` gives where they clash. */
  text: (pick: (clash: Clash) => string[]) => string;
};

/** Both sides' changes in one text, or null when they are too many to match the lines up. */
export function mergeLines(base: string, ours: string, theirs: string): Merged | null {
  const lines = base.split("\n");
  const mine = hunks(lines, ours.split("\n"));
  const yours = mine && hunks(lines, theirs.split("\n"));
  if (!yours) return null;
  const all = [
    ...byLine(mine, yours).map((hunk) => ({ hunk, side: 0 })),
    ...byLine(yours, mine).map((hunk) => ({ hunk, side: 1 })),
  ].sort((p, q) => p.hunk.start - q.hunk.start || p.hunk.end - q.hunk.end || p.side - q.side);
  const parts: Array<string[] | Clash> = [];
  const add = (part: string[] | Clash) => {
    const last = parts.at(-1);
    if (Array.isArray(part)) {
      if (part.length > 0) parts.push(part);
    } else if (last && !Array.isArray(last)) {
      // One line after another is one place to look at.
      last.ours = last.ours.concat(part.ours);
      last.theirs = last.theirs.concat(part.theirs);
    } else parts.push(part);
  };
  let at = 0;
  /** How many lines longer than the base the file is, up to `at`. */
  let longer = 0;
  while (all.length > 0) {
    const { start } = all[0]!.hunk;
    let { end } = all[0]!.hunk;
    const sides: Hunk[][] = [[], []];
    // Changes that overlap are one place, and so are two inserts at one spot (their order would be a guess).
    do {
      const { hunk, side } = all.shift()!;
      sides[side]!.push(hunk);
      end = Math.max(end, hunk.end);
    } while (all[0] && (all[0].hunk.start < end || (all[0].hunk.end === start && end === start)));
    const a = written(lines, sides[0]!, start, end);
    const b = written(lines, sides[1]!, start, end);
    add(lines.slice(at, start));
    if (sides[1]!.length === 0) add(a);
    else if (sides[0]!.length === 0) add(b);
    else {
      // The same change on both sides is no conflict, and neither are the lines it shares.
      const [head, tail] = shared(a, b);
      const was = lines.slice(start + head, Math.max(start + head, end - tail));
      const ours = a.slice(head, a.length - tail);
      const theirs = b.slice(head, b.length - tail);
      const only = (side: string[]) =>
        side.length === was.length && side.every((line, i) => line === was[i]);
      add(a.slice(0, head));
      // One side did no more here than what they share: the other did that too, and went on.
      if (only(ours)) add(theirs);
      else if (only(theirs)) add(ours);
      else if (ours.length + theirs.length > 0)
        add({ line: start + longer + head + 1, ours, theirs });
      add(a.slice(a.length - tail));
    }
    longer += a.length - (end - start);
    at = end;
  }
  add(lines.slice(at));
  return {
    clashes: parts.filter((part): part is Clash => !Array.isArray(part)),
    text: (pick) => parts.flatMap((part) => (Array.isArray(part) ? part : pick(part))).join("\n"),
  };
}

/** Where clashes are in the file as it is now, in words. */
export function placesOf(clashes: Clash[]): string {
  const at = clashes.map(({ line, ours }) =>
    ours.length > 1 ? `${line}–${line + ours.length - 1}` : `${line}`,
  );
  const left = at.length - 3;
  const more = left > 0 ? ` and ${left} more ${left === 1 ? "place" : "places"}` : "";
  const one = at.length === 1 && !at[0]!.includes("–");
  return `${one ? "line" : "lines"} ${at.slice(0, 3).join(", ")}${more}`;
}

export type MergeResult = { ok: true; text: string } | { ok: false };

export function mergeThree(base: string, ours: string, theirs: string): MergeResult {
  if (ours === base || ours === theirs) return { ok: true, text: theirs };
  if (theirs === base) return { ok: true, text: ours };
  const merged = mergeLines(base, ours, theirs);
  return merged && merged.clashes.length === 0
    ? { ok: true, text: merged.text(() => []) }
    : { ok: false };
}
