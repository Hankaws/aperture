/**
 * Undo and Revert take one change out of the files as they are now. What was
 * changed on them since, by hand or by a later change, stays. Where it is in the
 * way (the same lines, or a file the change made or removed) nothing is guessed:
 * nothing is taken back until the person has been told and agreed.
 */
import { LESSONS_PATH, lessonsForPrompt } from "./lessons.ts";
import { mergeLines, mergeThree, placesOf } from "./merge3.ts";
import type { Checkpoint } from "./types.ts";

type Files = Record<string, string>;

/** One change: its files as they were before it, and as it left them. */
export type Step = Pick<Checkpoint, "before" | "left" | "moved">;

export type TakenBack = {
  /** The files without the change, and without what is in the way of that. */
  files: Files;
  /** Files with something newer that stays. */
  newer: string[];
  /** What is newer and would be lost, a line for each file. */
  inTheWay: string[];
};

/** One file without the change. With `way`, only at the cost it names. */
type Back = { text: string | null; newer?: boolean; way?: string };

const REMOVED = "was removed since, and would come back";

function own<T>(map: Record<string, T> | undefined, path: string): T | undefined {
  return map && Object.hasOwn(map, path) ? map[path] : undefined;
}

/** The editor writes \n: a file that came with \r\n has changed on every line once typed in. */
function endsLike(now: string, text: string): string {
  return now.includes("\r\n") ? text : text.replaceAll("\r\n", "\n");
}

function backFrom(
  was: string | null,
  left: string | null | undefined,
  now: string | undefined,
): Back {
  // Saved before `left` was kept: there is no telling what is newer.
  if (left === undefined || now === (left ?? undefined)) return { text: was };
  if (left === was || now === (was ?? undefined)) return { text: now ?? null };
  if (now === undefined) return { text: was, way: REMOVED };
  if (left === null) return { text: was, way: "was made again since, and would be replaced" };
  if (was === null) return { text: null, way: "was changed since, and would be deleted" };
  const base = endsLike(now, left);
  const old = endsLike(now, was);
  if (now === base) return { text: old };
  const merged = mergeLines(base, now, old);
  if (!merged) return { text: old, way: "was changed too much since, and that would be lost" };
  const text = merged.text(({ theirs }) => theirs);
  return merged.clashes.length === 0
    ? { text, newer: true }
    : {
        text,
        way: `was changed again at ${placesOf(merged.clashes)}, and that would be lost`,
      };
}

/** A renamed file. The rename itself changes no text, so whatever differs in the file is newer. */
function renamedBack(was: string | null, left: string | null | undefined, now?: string): Back {
  if (now === undefined) return { text: was, way: REMOVED };
  const back = backFrom(was, left, now);
  return { ...back, newer: !back.way && back.text !== was };
}

/** The app writes the lessons itself, so what it added since stays and is never in the way. */
function lessonsBack(was: string | null, left: string | null, now: string | undefined): Back {
  const text = mergeLines(left ?? "", now ?? "", was ?? "")?.text(({ ours }) => ours) ?? now ?? "";
  return { text: lessonsForPrompt(text) ? text : null };
}

export function takeBack(files: Files, step: Step): TakenBack {
  const next = { ...files };
  const newer: string[] = [];
  const inTheWay: string[] = [];
  const newName = new Map(step.moved);
  const newNames = new Set(newName.values());
  for (const [path, was] of Object.entries(step.before)) {
    // A file that was renamed goes back with its old name, below.
    if (newNames.has(path)) continue;
    const at = newName.get(path) ?? path;
    const left = own(step.left, at);
    const now = own(files, at);
    if (at !== path && own(files, path) !== undefined) {
      if (now === undefined) continue;
      inTheWay.push(`${path} was made again since, and would be replaced`);
    }
    const back =
      at !== path
        ? renamedBack(was, left, now)
        : path === LESSONS_PATH && left !== undefined && now !== (left ?? undefined)
          ? lessonsBack(was, left, now)
          : backFrom(was, left, now);
    if (back.way) inTheWay.push(`${at} ${back.way}`);
    if (back.newer) newer.push(path);
    if (at !== path) delete next[at];
    if (back.text === null) delete next[path];
    else next[path] = back.text;
  }
  return { files: next, newer, inTheWay };
}

/** `inTheWay` as one sentence, with the first few files. */
export function wayInWords(inTheWay: string[]): string {
  const more = inTheWay.length - 3;
  const said = more > 0 ? [...inTheWay.slice(0, 3), `and ${more} more`] : inTheWay;
  return said.length > 0 ? `${said.join("; ")}.` : "";
}

/** What a step left in a file, once it writes there again. */
function leftAfter(
  left: string | null | undefined,
  was: string | undefined,
  now: string | undefined,
): string | null | undefined {
  if (left === undefined || was === now) return left;
  if (left === null || was === undefined || now === undefined || was === left) return now ?? null;
  // What was typed in between is not the step's: only what this write changed goes on what it had left.
  return mergeLines(was, endsLike(was, left), now)?.text(({ theirs }) => theirs) ?? left;
}

/** `step` with one more write of these files: `was` before it, `now` after it. */
export function withWrite<T extends Step>(step: T, paths: string[], was: Files, now: Files): T {
  const before = { ...step.before };
  const left = { ...step.left };
  for (const path of paths) {
    const known = Object.hasOwn(step.before, path);
    const after = known
      ? leftAfter(own(step.left, path), own(was, path), own(now, path))
      : (own(now, path) ?? null);
    if (!known) before[path] = own(was, path) ?? null;
    if (after !== undefined) left[path] = after;
  }
  return { ...step, before, left };
}

/** Whether both hold this very write: one Apply can be in the steps of two replies, and in a commit. */
export function sameWrite(a: Step, b: Step, path: string): boolean {
  return (
    Object.hasOwn(a.before, path) &&
    Object.hasOwn(b.before, path) &&
    a.before[path] === b.before[path] &&
    own(a.left, path) === own(b.left, path)
  );
}

/** What a step did to a file, told without the change it was made on. Null where the two cannot be told apart. */
function without(undone: Step, step: Step, path: string): [was: string, left: string] | null {
  const texts = [undone, step].flatMap(({ before, left }) => [own(before, path), own(left, path)]);
  if (!texts.every((text) => typeof text === "string")) return null;
  const [old, change, ...both] = texts as [string, string, string, string];
  const [was, left] = both.map((text) => mergeThree(change, text, old));
  return was!.ok && left!.ok ? [was!.text, left!.text] : null;
}

/** A step in a list of them: a commit names its files too. */
type Listed = Step & { createdAt: number; paths?: string[] };

/**
 * The other steps, once `undone` is taken back. The very write it took back is gone from each that has it
 * too. What a later one did to the same file is told without it: that it is missing now is not something
 * newer, and undoing the later one does not bring any of it back.
 */
export function withoutWrites<T extends Listed>(steps: T[], undone: Listed): T[] {
  return steps.flatMap((step) => {
    const shared = Object.keys(step.before).filter((path) => Object.hasOwn(undone.before, path));
    if (shared.length === 0) return step;
    const before = { ...step.before };
    const left = { ...step.left };
    for (const path of shared) {
      if (sameWrite(step, undone, path)) {
        delete before[path];
        delete left[path];
      } else if (step.createdAt > undone.createdAt) {
        const told = without(undone, step, path);
        if (told) [before[path], left[path]] = told;
      }
    }
    if (Object.keys(before).length === 0) return [];
    const paths = step.paths?.filter((path) => Object.hasOwn(before, path));
    return { ...step, before, ...(step.left ? { left } : {}), ...(paths ? { paths } : {}) };
  });
}

/**
 * An applied edit as it waits again. One from this browser's saved copy has lost its texts: the step
 * has them, unless it was saved before `left` was. Then the edit stays as it is.
 */
export function stagedAgain<T extends { path: string; trimmed?: boolean }>(
  edit: T,
  { before, left }: Partial<Step>,
): T {
  if (!edit.trimmed) return { ...edit, status: "pending" };
  const oldText = own(before, edit.path);
  const newText = own(left, edit.path);
  if (oldText === undefined || newText === undefined) return edit;
  const texts = { oldText: oldText ?? "", newText: newText ?? "" };
  return { ...edit, ...texts, status: "pending", trimmed: undefined, stats: undefined };
}
