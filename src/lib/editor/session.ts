import type { FileHistory } from "./file-history.ts";

/** What the editor keeps of a file while another one is shown. */
export type EditorSession = {
  anchor: number;
  head: number;
  scrollTop: number;
  history?: FileHistory;
};

/** How many files keep their cursor and Ctrl+Z. The one left longest ago goes first. */
const KEPT_FILES = 60;

const sessions = new Map<number, EditorSession>();
const keys = new Map<string, number>();
let lastKey = 0;
let project = 0;

/**
 * Which file a path is, for the editor. A renamed or moved file stays the same
 * one, so its cursor and Ctrl+Z go along. Once another project is open
 * (`opened` in the store went up), the same path is another file.
 */
export function fileKey(path: string, opened: number): number {
  if (opened !== project) {
    project = opened;
    keys.clear();
    sessions.clear();
  }
  const key = keys.get(path) ?? ++lastKey;
  keys.set(path, key);
  return key;
}

/** The file at `from` is at `to` now. A new file at `from` is another one. */
export function moveFileKey(from: string, to: string) {
  const key = keys.get(from);
  keys.delete(from);
  if (key === undefined) keys.delete(to);
  else keys.set(to, key);
}

export function saveSession(key: number, session: EditorSession) {
  sessions.delete(key);
  sessions.set(key, session);
  if (sessions.size > KEPT_FILES) sessions.delete(sessions.keys().next().value!);
}

export function loadSession(key: number): EditorSession | undefined {
  return sessions.get(key);
}

export function clampSession(session: EditorSession, length: number): EditorSession {
  return {
    anchor: Math.max(0, Math.min(session.anchor, length)),
    head: Math.max(0, Math.min(session.head, length)),
    scrollTop: Math.max(0, session.scrollTop),
  };
}

/**
 * What turns `was` into `now`, as one replaced stretch, and where a place in the old text is after it.
 * A caret beyond the stretch stays at its words; one inside keeps its distance from the start.
 */
export function replacedStretch(was: string, now: string) {
  const shorter = Math.min(was.length, now.length);
  let from = 0;
  while (from < shorter && was[from] === now[from]) from++;
  let same = 0;
  while (same < shorter - from && was.at(-1 - same) === now.at(-1 - same)) same++;
  const to = was.length - same;
  return {
    change: { from, to, insert: now.slice(from, now.length - same) },
    place: (at: number) =>
      at > from && at >= to ? at + now.length - was.length : Math.min(at, now.length),
  };
}
