/**
 * One project, open in several tabs of one browser.
 *
 * The browser keeps the open project as one entry, and every tab writes all of
 * it. Written from what a tab happens to have in memory, a click in one tab
 * would take back what was done in another since. So before a tab writes, and
 * when another one has written, it takes in what is there: what both had last
 * (`base`) tells what changed here (`mine`) and what changed there (`theirs`).
 *
 * What is only a view of the project (the open tabs, the file on screen) is
 * each tab's own, and is not in here.
 *
 * Pure: tests import it directly.
 */
import type { GithubOrigin } from "../github/roundtrip.ts";
import type { RunCopy } from "./copies.ts";
import { mergeThree } from "./merge3.ts";
import type { SentSave } from "./sync.ts";
import type { ChatMessage, Checkpoint, LocalCommit } from "./types.ts";

export type SharedProject = {
  workspaceInstanceId: string;
  projectId: string | null;
  revision: number | null;
  syncedHash: string | null;
  sentSaves: SentSave[];
  name: string;
  files: Record<string, string>;
  dirtyPaths: string[];
  messages: ChatMessage[];
  checkpoints: Checkpoint[];
  commits: LocalCommit[];
  copies: RunCopy[];
  refusals: string[];
  kept: string[];
  github: GithubOrigin | null;
};

type Row = { id: string };

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Two tabs that show different projects have nothing to tell each other. */
export function sameProject(
  a: Pick<SharedProject, "projectId" | "workspaceInstanceId">,
  b: Pick<SharedProject, "projectId" | "workspaceInstanceId">,
): boolean {
  if (a.projectId && b.projectId) return a.projectId === b.projectId;
  return a.workspaceInstanceId === b.workspaceInstanceId;
}

/** Whoever changed it has it; where both did, this tab. */
function pick<T>(base: T, mine: T, theirs: T): T {
  return same(mine, base) ? theirs : mine;
}

/** The same for rows with an id: what was added or removed on either side is so in the result. */
function rows<T extends Row>(base: T[], mine: T[], theirs: T[]): T[] {
  // The order says something too: what was written last is what Undo takes back.
  if (same(theirs, base)) return mine;
  if (same(mine, base)) return theirs;
  const byId = (list: T[]) => new Map(list.map((row) => [row.id, row]));
  const [before, here, there] = [byId(base), byId(mine), byId(theirs)];
  const kept = theirs.flatMap((row) => {
    const own = here.get(row.id);
    const was = before.get(row.id);
    if (own) return [was ? pick(was, own, row) : own];
    // Gone here: removed here, unless it is new, or went on changing there.
    return was && same(was, row) ? [] : [row];
  });
  const added = mine.filter((row) => {
    const was = before.get(row.id);
    return !there.has(row.id) && (!was || !same(was, row));
  });
  return [...kept, ...added];
}

function files(base: SharedProject, mine: SharedProject, theirs: SharedProject) {
  const out: Record<string, string> = {};
  const clashes: string[] = [];
  const text = (of: SharedProject, path: string) =>
    Object.hasOwn(of.files, path) ? of.files[path]! : null;
  for (const path of new Set([...Object.keys(theirs.files), ...Object.keys(mine.files)])) {
    const [was, here, there] = [text(base, path), text(mine, path), text(theirs, path)];
    let left = here === was ? there : here;
    if (here !== was && there !== was && here !== there) {
      // Removed in one tab and changed in the other: the change stays.
      if (here === null || there === null) left = here ?? there;
      else {
        const merged = mergeThree(was ?? "", here, there);
        if (merged.ok) left = merged.text;
        else clashes.push(path);
      }
    }
    if (left !== null) out[path] = left;
  }
  return { files: out, clashes };
}

/** Which saved version the files stand on. The newest that either tab knows of is what the account has. */
function saved(base: SharedProject, mine: SharedProject, theirs: SharedProject) {
  const { projectId, revision, syncedHash } =
    mine.projectId !== theirs.projectId
      ? mine.projectId
        ? mine
        : theirs
      : (mine.revision ?? -1) === (theirs.revision ?? -1)
        ? { ...theirs, syncedHash: pick(base.syncedHash, mine.syncedHash, theirs.syncedHash) }
        : (mine.revision ?? -1) > (theirs.revision ?? -1)
          ? mine
          : theirs;
  const own = mine.sentSaves.filter((save) => !theirs.sentSaves.some((one) => same(one, save)));
  return { projectId, revision, syncedHash, sentSaves: [...theirs.sentSaves, ...own].slice(-10) };
}

/**
 * This tab's project with the other tab's changes in it. `clashes` are files where both changed the
 * same lines: this tab's text stays. `ahead` when the result has something the other tab did not save.
 */
export function takeIn(
  base: SharedProject,
  mine: SharedProject,
  theirs: SharedProject,
): { project: SharedProject; clashes: string[]; ahead: boolean } {
  const written = files(base, mine, theirs);
  const dirty = (of: SharedProject, path: string) => of.dirtyPaths.includes(path);
  const project: SharedProject = {
    workspaceInstanceId: mine.workspaceInstanceId,
    ...saved(base, mine, theirs),
    name: pick(base.name, mine.name, theirs.name),
    files: written.files,
    dirtyPaths: [...new Set([...theirs.dirtyPaths, ...mine.dirtyPaths])].filter(
      (path) =>
        Object.hasOwn(written.files, path) &&
        pick(dirty(base, path), dirty(mine, path), dirty(theirs, path)),
    ),
    messages: rows(base.messages, mine.messages, theirs.messages),
    checkpoints: rows(base.checkpoints, mine.checkpoints, theirs.checkpoints),
    commits: rows(base.commits, mine.commits, theirs.commits),
    copies: rows(base.copies, mine.copies, theirs.copies),
    refusals: pick(base.refusals, mine.refusals, theirs.refusals),
    kept: pick(base.kept, mine.kept, theirs.kept),
    github: pick(base.github, mine.github, theirs.github),
  };
  // Field by field, whatever their order: a tab that is wrongly ahead saves, and is answered for ever.
  const ahead =
    !same(entries(project), entries(theirs)) ||
    (Object.keys(project) as (keyof SharedProject)[]).some(
      (field) =>
        field !== "workspaceInstanceId" &&
        field !== "files" &&
        !same(project[field], theirs[field]),
    );
  return { project, clashes: written.clashes, ahead };
}

/** Whether this tab has anything that is not in `base`, the project as it last read or wrote it. */
export function holdsMore(base: SharedProject, mine: SharedProject): boolean {
  const work = (of: SharedProject) => [
    of.workspaceInstanceId,
    of.name,
    entries(of),
    of.messages,
    of.checkpoints,
    of.commits,
    of.copies,
  ];
  return !same(work(base), work(mine));
}

const entries = (of: SharedProject) =>
  Object.entries(of.files).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

/** How many saves a save names, and how many of them a tab still has the text of. */
const NAMED = 12;
const REMEMBERED = 5;

/**
 * The saves in a project's line, newest first: its own and those it builds on. Older versions of the
 * editor did not say. Read from the front of the text, which can be megabytes long.
 */
function savesIn(text: string | null): string[] {
  const found = /^\{"saves":\[([^\]]*)\]/.exec(text ?? "");
  return found?.[1]?.match(/[0-9a-f]+/g) ?? [];
}

/**
 * What this tab knows of the project's saves. Another tab learns of a save a moment after it was
 * made. If it saves in that moment, it writes what it had before, and that must not look as if
 * somebody had taken this tab's work away. So each save names those it builds on, and what changed
 * there is told from the newest save that both know.
 */
export class KnownSaves {
  /** What the browser held when this tab last wrote the project there, or read it. */
  last: string | null = null;
  private texts: string[] = [];
  private line: string[] = [];

  /** This tab has read the text, or written it: all that is in it is in this tab as well. */
  add(text: string): void {
    this.last = text;
    this.texts = [...this.texts, text].slice(-REMEMBERED);
    this.line = [...new Set([...savesIn(text), ...this.line])].slice(0, NAMED);
  }

  /** The text of a new save. */
  write(shape: object, id = crypto.randomUUID().slice(0, 8)): string {
    return JSON.stringify({ saves: [id, ...this.line].slice(0, NAMED), ...shape });
  }

  /** The newest text both this tab and whoever saved `theirs` had. The last one, when that is not known. */
  sharedWith(theirs: string): string | null {
    const line = savesIn(theirs);
    const both = (text: string) => line.includes(savesIn(text)[0] ?? "");
    return this.texts.filter(both).at(-1) ?? this.last;
  }
}
