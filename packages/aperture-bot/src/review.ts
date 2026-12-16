/**
 * A review of a pull request, as GitHub takes it: each note the agent kept (a
 * likely bug, at least 80% sure: see `note_diff`) is placed on a line of the
 * pull request's diff, where GitHub accepts a review comment, and becomes a
 * fix to tick in the bot's reply. A note that cannot be placed is listed in
 * the reply instead. Pure, for tests.
 */
import type { DiffNote } from "../../../src/lib/workspace/types.ts";
import { quiet } from "./quiet.ts";

/** One changed file of a pull request: its text at the merge base and at the head. */
export type PullFile = {
  path: string;
  oldText: string;
  newText: string;
  /** `git diff` of this file, for the lines GitHub can comment on. */
  patch: string;
};

/** A note, placed on a line of the diff. */
export type Placed = {
  path: string;
  line: number;
  side: "RIGHT" | "LEFT";
  text: string;
  confidence: number;
};

/** A note that has no review comment on its line. */
export type Unplaced = {
  path: string;
  text: string;
  confidence: number;
  /** Set when it was on a line, but GitHub or the rules would not take the comment. */
  line?: number;
};

/** The lines of each side a diff's hunks cover: the only ones a review comment may name. */
export function hunkLines(patch: string): { right: Set<number>; left: Set<number> } {
  const right = new Set<number>();
  const left = new Set<number>();
  for (const match of patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm)) {
    const [oldStart, oldCount, newStart, newCount] = [
      Number(match[1]),
      match[2] === undefined ? 1 : Number(match[2]),
      Number(match[3]),
      match[4] === undefined ? 1 : Number(match[4]),
    ];
    for (let i = 0; i < oldCount; i += 1) left.add(oldStart + i);
    for (let i = 0; i < newCount; i += 1) right.add(newStart + i);
  }
  return { right, left };
}

/** Lines a hunk actually adds or removes. The unchanged lines around them are left out. */
export function changedLines(patch: string): { added: Set<number>; removed: Set<number> } {
  const added = new Set<number>();
  const removed = new Set<number>();
  let oldLine = 0;
  let newLine = 0;
  for (const line of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      oldLine = Number(hunk[1]);
      newLine = Number(hunk[2]);
      continue;
    }
    if (!oldLine && !newLine) continue;
    if (
      line.startsWith("diff ") ||
      line.startsWith("index ") ||
      line.startsWith("--- ") ||
      line.startsWith("+++ ") ||
      line.startsWith("\\")
    ) {
      continue;
    }
    if (line.startsWith("+")) {
      added.add(newLine);
      newLine += 1;
    } else if (line.startsWith("-")) {
      removed.add(oldLine);
      oldLine += 1;
    } else {
      oldLine += 1;
      newLine += 1;
    }
  }
  return { added, removed };
}

/**
 * Where a note sits: a changed line that holds its excerpt, or the first
 * unchanged line of the hunk if the excerpt is only there. A removed line is
 * on the left; anything else on the right.
 */
export function placeNote(file: PullFile, note: DiffNote): Placed | null {
  const excerpt = note.excerpt.trim();
  if (!excerpt) return null;
  const side = note.type === "del" ? "LEFT" : "RIGHT";
  const lines = (side === "LEFT" ? file.oldText : file.newText).split("\n");
  const hunks = hunkLines(file.patch);
  const allowed = side === "LEFT" ? hunks.left : hunks.right;
  const changed = changedLines(file.patch);
  const prefer = side === "LEFT" ? changed.removed : changed.added;
  const onChange: number[] = [];
  const onContext: number[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = i + 1;
    if (!allowed.has(lineNo) || !lines[i]!.includes(excerpt)) continue;
    (prefer.has(lineNo) ? onChange : onContext).push(lineNo);
  }
  const pool = onChange.length > 0 ? onChange : onContext;
  if (pool.length === 0) return null;
  // The shortest line that holds the excerpt is the one it is about, not a longer line that merely contains the words.
  let lineNo = pool[0]!;
  let size = lines[lineNo - 1]!.trim().length;
  for (const candidate of pool) {
    const next = lines[candidate - 1]!.trim().length;
    if (next < size) {
      lineNo = candidate;
      size = next;
    }
  }
  return {
    path: file.path,
    line: lineNo,
    side,
    text: quiet(note.text),
    confidence: note.confidence ?? 0.8,
  };
}

/** Every kept note on the files, placed where it can be, the rest listed. */
export function placeNotes(
  files: PullFile[],
  notes: Array<{ path: string; note: DiffNote }>,
): { placed: Placed[]; unplaced: Unplaced[] } {
  const placed: Placed[] = [];
  const unplaced: Unplaced[] = [];
  for (const { path, note } of notes) {
    const file = files.find((f) => f.path === path);
    const at = file ? placeNote(file, note) : null;
    if (at) placed.push(at);
    else unplaced.push({ path, text: quiet(note.text), confidence: note.confidence ?? 0.8 });
  }
  return { placed, unplaced };
}

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
};

/** The fix for a note, as a box to tick: where, and what is wrong. */
export function fixTask(note: { path: string; line?: number; text: string }): string {
  const where = note.line ? `${note.path}:${note.line}` : note.path;
  return clip(`Fix ${where}: ${note.text}`, 200);
}

/** A review comment's text, on its line: the bug, and the fix to tick. */
export function commentBody(note: Placed): string {
  return [
    `**Likely bug** · ${Math.round(note.confidence * 100)}% sure`,
    "",
    note.text,
    "",
    `**Fix:** ${fixTask(note)}`,
    "",
    "_Aperture Bot posts only what it is at least 80% sure is a bug. Tick that fix on this pull request._",
  ].join("\n");
}

/** One comment GitHub can take: two notes on the same line share it. */
export type ReviewComment = {
  path: string;
  line: number;
  side: "RIGHT" | "LEFT";
  body: string;
};

/**
 * Comments for a review, one per line. GitHub keeps one comment on a line of
 * a review, so two notes there become one comment that still names both fixes.
 */
export function reviewComments(notes: Placed[]): ReviewComment[] {
  const groups: Placed[][] = [];
  const at = new Map<string, number>();
  for (const note of notes) {
    const key = `${note.side}\0${note.path}\0${note.line}`;
    const found = at.get(key);
    if (found == null) {
      at.set(key, groups.length);
      groups.push([note]);
    } else groups[found]!.push(note);
  }
  return groups.map((group) => {
    const first = group[0]!;
    if (group.length === 1) {
      return { path: first.path, line: first.line, side: first.side, body: commentBody(first) };
    }
    const sure = Math.round(Math.min(...group.map((n) => n.confidence)) * 100);
    return {
      path: first.path,
      line: first.line,
      side: first.side,
      body: [
        `**Likely bugs** · at least ${sure}% sure`,
        "",
        ...group.flatMap((n) => [n.text, "", `**Fix:** ${fixTask(n)}`, ""]),
        "_Aperture Bot posts only what it is at least 80% sure is a bug. Tick those fixes on this pull request._",
      ].join("\n"),
    };
  });
}

/** True when a review comment already on the pull request says this note, on this line: a later push does not repeat it. A comment that does not name a line still counts for the whole file. */
export function alreadySaid(
  note: Placed,
  existing: Array<{ path: string; body: string; line?: number }>,
): boolean {
  return existing.some((c) => {
    if (c.path !== note.path || !c.body.includes(note.text)) return false;
    return c.line == null || c.line === note.line;
  });
}

/** How many, in words: "1 likely bug", "3 likely bugs". */
export function bugCount(n: number): string {
  return n === 1 ? "1 likely bug" : `${n} likely bugs`;
}
