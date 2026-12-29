import { LESSONS_PATH } from "../workspace/lessons.ts";
import { isSecretPath } from "../security/redact.ts";

/** Where an opened project came from, plus a stamp of each file at that moment. */
export type GithubOrigin = {
  owner: string;
  repo: string;
  branch: string;
  sha: string;
  stamps: Record<string, string>;
  /** Default branch, so a feature branch can be merged back. */
  defaultBranch?: string;
  /** Pull request opened from this editor, if one is still open. */
  pull?: number;
};

/** Owner, repo, and the commit that was opened. Stamps are added on the client. */
export type GithubSource = Omit<GithubOrigin, "stamps">;

export type GithubChange = { path: string; content: string } | { path: string; deleted: true };

/** A short stamp, not a secret. Length is part of it so two different files rarely collide. */
export function fileStamp(text: string): string {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = Math.imul(h, 33) ^ text.charCodeAt(i);
  return `${(h >>> 0).toString(36)}.${text.length}`;
}

export function stampFiles(files: Record<string, string>): Record<string, string> {
  const stamps: Record<string, string> = {};
  for (const [path, text] of Object.entries(files)) stamps[path] = fileStamp(text);
  return stamps;
}

/**
 * The project's lessons (`.aperture/lessons.md`): what was saved for this
 * project. A send includes them unless the person leaves them out, so the
 * GitHub bot can read them from the repository. Left out, they stay in this
 * editor. A note saved for every project is not this file, and it is not a
 * bot rule.
 */
export const LESSONS_FILE = LESSONS_PATH;

/**
 * What to send; the project's lessons, held back only when the person leaves
 * them out; and secret files such as `.env`, which are never sent. Deleting
 * a secret file is sent: that takes it out of the repository.
 */
export function sendable(
  changes: GithubChange[],
  opts: { includeLessons: boolean },
): { send: GithubChange[]; held: GithubChange[]; secrets: GithubChange[] } {
  const secret = (change: GithubChange) => !("deleted" in change) && isSecretPath(change.path);
  const lessons = (change: GithubChange) => !opts.includeLessons && change.path === LESSONS_FILE;
  return {
    send: changes.filter((change) => !secret(change) && !lessons(change)),
    held: changes.filter((change) => !secret(change) && lessons(change)),
    secrets: changes.filter(secret),
  };
}

/**
 * The repository's files after a send: the stamps as they were, with only
 * what was sent updated. A held-back file still differs from the repository,
 * and a file edited while the send was in flight is still unsent.
 */
export function stampsAfterSend(
  stamps: Record<string, string>,
  sent: GithubChange[],
): Record<string, string> {
  const next = { ...stamps };
  for (const change of sent) {
    if ("deleted" in change) delete next[change.path];
    else next[change.path] = fileStamp(change.content);
  }
  return next;
}

/** Files that differ from the commit that was opened. Unchanged files are left out. */
export function changesSince(
  stamps: Record<string, string>,
  files: Record<string, string>,
): GithubChange[] {
  const changes: GithubChange[] = [];
  for (const [path, text] of Object.entries(files)) {
    if (stamps[path] !== fileStamp(text)) changes.push({ path, content: text });
  }
  for (const path of Object.keys(stamps)) {
    if (!(path in files)) changes.push({ path, deleted: true });
  }
  changes.sort((a, b) => a.path.localeCompare(b.path));
  return changes;
}

/** Which of these files GitHub does not have as they are here. A secret file is never sent, so it does not wait. */
export function waitingToSend(
  stamps: Record<string, string>,
  files: Record<string, string>,
  paths: Iterable<string>,
): string[] {
  return [...new Set(paths)].filter((path) => {
    const text = files[path];
    if (text === undefined) return path in stamps;
    return !isSecretPath(path) && stamps[path] !== fileStamp(text);
  });
}

/**
 * The mode to write a changed file with: the mode it had at the commit it came
 * from, so an executable script stays executable and a symlink stays a link.
 * A new file, or one GitHub's tree listing did not include, is a plain file.
 */
export function blobModes(entries: unknown): Map<string, string> {
  const modes = new Map<string, string>();
  if (!Array.isArray(entries)) return modes;
  for (const entry of entries) {
    const rec = entry as { path?: unknown; mode?: unknown; type?: unknown };
    if (rec.type !== "blob" || typeof rec.path !== "string") continue;
    if (rec.mode === "100755" || rec.mode === "120000") modes.set(rec.path, rec.mode);
  }
  return modes;
}

/**
 * What to write a changed file with, for a commit on the tree `entries` lists: the mode it had,
 * or for a new path the mode of the file that moved there. `sha` is the blob's, so a file that
 * only moved is told by its content; a script that changed on the way, by its name.
 */
export function modeReader(
  entries: unknown,
  changes: readonly GithubChange[],
): (path: string, sha: string) => string {
  const modes = blobModes(entries);
  const gone = new Set(changes.filter((c) => "deleted" in c).map((c) => c.path));
  const there = new Set<string>();
  const moved = new Map<string, string>();
  const name = (path: string) => path.split("/").pop()!.toLowerCase();
  for (const entry of Array.isArray(entries) ? entries : []) {
    const { path, sha } = entry as { path?: unknown; sha?: unknown };
    if (typeof path !== "string") continue;
    there.add(path);
    const mode = modes.get(path);
    if (!mode || !gone.has(path)) continue;
    if (typeof sha === "string") moved.set(sha, mode);
    if (mode === "100755") moved.set(name(path), mode);
  }
  return (path, sha) =>
    modes.get(path) ??
    (there.has(path) ? undefined : (moved.get(sha) ?? moved.get(name(path)))) ??
    "100644";
}

/** Accepts classic and fine-grained tokens. Rejects anything that is not a token. */
export function cleanGithubToken(raw: string): string | null {
  const token = raw.trim();
  if (token.length < 20 || token.length > 255) return null;
  if (!/^[A-Za-z0-9_]+$/.test(token)) return null;
  return token;
}

/**
 * Older versions kept the token in localStorage, where any script on the page
 * could read it. It is now only read once, moved to the account (encrypted),
 * and removed. Nothing writes it here any more.
 */
const TOKEN_KEY = "aperture-github-token";

export function readGithubToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(TOKEN_KEY);
    return raw ? cleanGithubToken(raw) : null;
  } catch {
    return null;
  }
}

export function clearGithubToken(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_KEY);
}
