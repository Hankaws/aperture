/**
 * Git on the runner: checking out a pull request's branch before a run, and
 * after a clear one, a commit of exactly the files the bot wrote, pushed with
 * the token actions/checkout left in the repository's git config; and a pull
 * request's changes, read for a review.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import { git } from "../../agent-check/src/git.ts";
import type { PullFile } from "./review.ts";

export type Author = { name: string; email: string };

/** The identity GitHub shows for commits made with a workflow's token. */
export const BOT_AUTHOR: Author = {
  name: "Aperture Bot",
  email: "41898282+github-actions[bot]@users.noreply.github.com",
};

/**
 * The commit author for whoever the token posts as: a GitHub App's bot user
 * (`my-app[bot]`), so its commits show the app's name and avatar, or else
 * the workflow's own identity.
 */
export function authorFor(poster: { login: string; id: number } | null): Author {
  if (!poster || !poster.login.endsWith("[bot]") || poster.login === "github-actions[bot]")
    return BOT_AUTHOR;
  return { name: "Aperture Bot", email: `${poster.id}+${poster.login}@users.noreply.github.com` };
}

export function slug(text: string, max = 40): string {
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return words.slice(0, max).replace(/-+$/, "") || "change";
}

function remoteHas(cwd: string, branch: string): boolean {
  return git(["ls-remote", "--heads", "origin", branch], cwd).trim() !== "";
}

/** `aperture/12-fix-the-cart`, or `-2`, `-3`… when an earlier run used that name. */
export function freeBranch(cwd: string, number: number, title: string): string {
  const base = `aperture/${number}-${slug(title)}`;
  if (!remoteHas(cwd, base)) return base;
  for (let n = 2; ; n += 1) if (!remoteHas(cwd, `${base}-${n}`)) return `${base}-${n}`;
}

/** Puts the checkout on a pull request's branch, as it is on the remote now. */
export function checkoutPullHead(cwd: string, ref: string): void {
  git(["fetch", "--no-tags", "origin", `+refs/heads/${ref}:refs/remotes/origin/${ref}`], cwd);
  git(["checkout", "-B", ref, `refs/remotes/origin/${ref}`], cwd);
}

/**
 * Fetches a pull request's base branch, with the history Agent Check needs to
 * find where the two meet: actions/checkout clones one commit deep, so a
 * shallow checkout is deepened first. Returns the ref to compare against.
 */
export function fetchBase(cwd: string, ref: string): string {
  const spec = `+refs/heads/${ref}:refs/remotes/origin/${ref}`;
  const shallow = git(["rev-parse", "--is-shallow-repository"], cwd).trim() === "true";
  git(["fetch", "--no-tags", ...(shallow ? ["--unshallow"] : []), "origin", spec], cwd);
  return `refs/remotes/origin/${ref}`;
}

/** Commits exactly `paths` (relative to `cwd`) and returns the commit. */
export function commitFiles(
  cwd: string,
  paths: string[],
  message: string,
  author: Author = BOT_AUTHOR,
): string {
  // -A stages a path the run removed (a moved file) as well as one it wrote.
  git(["add", "-A", "--", ...paths], cwd);
  git(
    [
      "-c",
      `user.name=${author.name}`,
      "-c",
      `user.email=${author.email}`,
      "commit",
      "--no-verify",
      "-m",
      message,
    ],
    cwd,
  );
  return git(["rev-parse", "HEAD"], cwd).trim();
}

export function push(cwd: string, branch: string): void {
  git(["push", "origin", `HEAD:refs/heads/${branch}`], cwd);
}

/** The change to `paths` as a diff, new files included, for a reply on the thread. */
export function diffOf(cwd: string, paths: string[], max = 30_000): string {
  if (paths.length === 0) return "";
  // Only files that are there: marking a removed one would stage its removal and drop it from the diff.
  const present = paths.filter((path) => existsSync(join(cwd, path)));
  if (present.length) git(["add", "--intent-to-add", "--", ...present], cwd);
  const diff = git(["diff", "--no-color", "--", ...paths], cwd);
  return diff.length <= max ? diff : `${diff.slice(0, max)}\n… (cut at ${max} characters)`;
}

/** At most this many files, each at most this long, go to a review: the rest are counted, not read. */
export const REVIEW_LIMITS = { files: 30, chars: 200_000 };

/**
 * A pull request's changed files, at the point it branched from its base and
 * at its head, read from git. The head is fetched as `refs/pull/<n>/head`,
 * which a fork's pull request has too: its commits are only read, never
 * checked out or run. Binary and very large files are left out.
 */
export function pullFiles(
  cwd: string,
  number: number,
  baseRef: string,
): { head: string; files: PullFile[]; skipped: number } {
  const base = fetchBase(cwd, baseRef);
  const ref = `refs/remotes/origin/pull/${number}`;
  git(["fetch", "--no-tags", "origin", `+refs/pull/${number}/head:${ref}`], cwd);
  const head = git(["rev-parse", ref], cwd).trim();
  const from = git(["merge-base", base, head], cwd).trim();
  const show = (sha: string, path: string) => git(["show", `${sha}:${path}`], cwd);
  const files: PullFile[] = [];
  let skipped = 0;
  const changed = git(["diff", "--name-status", "--no-renames", from, head], cwd)
    .split("\n")
    .filter(Boolean);
  for (const line of changed) {
    const [status, path] = line.split("\t") as [string, string | undefined];
    if (!path) continue;
    if (files.length >= REVIEW_LIMITS.files) {
      skipped += 1;
      continue;
    }
    const oldText = status.startsWith("A") ? "" : show(from, path);
    const newText = status.startsWith("D") ? "" : show(head, path);
    if (
      oldText.includes("\0") ||
      newText.includes("\0") ||
      oldText.length > REVIEW_LIMITS.chars ||
      newText.length > REVIEW_LIMITS.chars
    ) {
      skipped += 1;
      continue;
    }
    const patch = git(["diff", "-U3", "--no-renames", from, head, "--", path], cwd);
    files.push({ path, oldText, newText, patch });
  }
  return { head, files, skipped };
}

/**
 * The TODO, FIXME and HACK lines in the checkout's tracked files, as
 * `path:line: text`, for the daily brief to weigh. None, or no git: empty.
 */
export function todoLines(cwd: string, max = 20): string[] {
  let out: string;
  try {
    out = git(
      [
        "grep",
        "-n",
        "-I",
        "-E",
        "\\b(TODO|FIXME|HACK)\\b",
        "--",
        ".",
        ":!*.lock",
        ":!package-lock.json",
      ],
      cwd,
    );
  } catch {
    // git grep exits 1 when nothing matches.
    return [];
  }
  return out
    .split("\n")
    .filter(Boolean)
    .slice(0, max)
    .map((line) => (line.length > 200 ? `${line.slice(0, 199)}…` : line.trim()));
}
