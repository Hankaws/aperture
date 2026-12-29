/**
 * The project as the agent reads it, and what it may write back. The agent
 * reads the tracked files under the working directory; `draftOf` puts what it
 * edited back on their real text, never under `.github/`, never in a secrets
 * file, a lockfile or anything a link leads to.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { git } from "../../agent-check/src/git.ts";
import { losesValue, restoreRedacted, takesValue } from "../../../src/lib/agent/unredact.ts";
import { isSecretPath, redactSecrets, safeRelPath } from "../../../src/lib/security/redact.ts";
import type { ProposedEdit } from "../../../src/lib/workspace/types.ts";

export const FILE_LIMITS = { files: 5_000, fileBytes: 200_000, totalBytes: 20_000_000 } as const;

const SKIPPED_DIR = /(^|\/)(node_modules|\.git)\//;

export type WorkingFiles = {
  files: Array<{ path: string; content: string }>;
  /** Text files over the limits: the agent is told they are there, and may not write them. */
  leftOut: string[];
};

/** `beyond`: under a link, or under something that is no folder. */
type Kind = "nothing" | "file" | "folder" | "link" | "beyond" | "other";

/** Tells what is at a path under `cwd` without following a link. It looks at each folder once. */
function lookIn(cwd: string): (path: string) => Kind {
  const folders = new Map<string, Kind>();
  const folder = (path: string): Kind => {
    const known = folders.get(path) ?? look(path);
    folders.set(path, known);
    return known;
  };
  const look = (path: string): Kind => {
    const cut = path.lastIndexOf("/");
    const above = cut === -1 ? "folder" : folder(path.slice(0, cut));
    if (above !== "folder") return above === "nothing" ? "nothing" : "beyond";
    const stat = lstatSync(join(cwd, path), { throwIfNoEntry: false });
    if (!stat) return "nothing";
    if (stat.isSymbolicLink()) return "link";
    return stat.isFile() ? "file" : stat.isDirectory() ? "folder" : "other";
  };
  return look;
}

/** Whether the link at `path` ends at a file of the project that the agent may read. */
function leadsInside(cwd: string, path: string, project: Set<string>): boolean {
  try {
    const end = relative(realpathSync(cwd), realpathSync(join(cwd, path))).replaceAll(sep, "/");
    return project.has(end) && !SKIPPED_DIR.test(end) && !isSecretPath(end);
  } catch {
    // It leads nowhere.
    return false;
  }
}

/**
 * The project's text files under `cwd`, paths relative to it, as they are on disk now: the
 * tracked ones, and `added`, those an earlier round of this run wrote and git does not know yet.
 */
export function loadWorkingFiles(cwd: string, added: string[] = []): WorkingFiles {
  const paths = new Set([...git(["ls-files", "-z"], cwd).split("\0").filter(Boolean), ...added]);
  const look = lookIn(cwd);
  const files: WorkingFiles["files"] = [];
  const leftOut: string[] = [];
  let total = 0;
  for (const path of paths) {
    if (SKIPPED_DIR.test(path)) continue;
    const kind = look(path);
    // Anything else is a submodule, or was tracked and is gone from the working tree.
    if (kind !== "file" && !(kind === "link" && leadsInside(cwd, path, paths))) continue;
    let bytes: Buffer;
    try {
      bytes = readFileSync(join(cwd, path));
    } catch {
      continue;
    }
    if (bytes.includes(0)) continue;
    if (
      bytes.length > FILE_LIMITS.fileBytes ||
      files.length >= FILE_LIMITS.files ||
      total + bytes.length > FILE_LIMITS.totalBytes
    ) {
      leftOut.push(path);
      continue;
    }
    total += bytes.length;
    files.push({ path, content: bytes.toString("utf8") });
  }
  return { files, leftOut };
}

const LOCKFILES = new Set([
  "package-lock.json",
  "npm-shrinkwrap.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
]);

/** Why the bot will not write `path`, or null when it may. */
export function refusedReason(path: string): string | null {
  const safe = safeRelPath(path);
  if (!safe || safe !== path) return "not a plain path inside the project";
  if (safe.startsWith(".github/") || safe === ".github")
    return "workflows and repository settings are changed by people";
  if (SKIPPED_DIR.test(`${safe}/`)) return "installed packages and git's own files";
  if (isSecretPath(safe)) return "a secrets file";
  if (LOCKFILES.has(safe.split("/").pop()!)) return "a lockfile, which the package manager writes";
  return null;
}

export type Refused = { path: string; reason: string };

/** What the edits of a turn come to. */
export type Draft = {
  /** The files that change: each one's text, or null when it goes. */
  texts: Map<string, string | null>;
  /** Not written, whatever the edit says. */
  refused: Refused[];
  /** Not written as it is. The agent can make the change another way. */
  held: Refused[];
};

export const LOSES = "it would put [redacted] in place of a value that was hidden from the agent";
const TAKES = "it takes out a value that was hidden from the agent, and nothing here keeps it";
const IN_THE_WAY: Record<Exclude<Kind, "nothing">, string> = {
  file: "a file is there that the agent was not shown: it is binary, very large or not in git",
  folder: "a folder has that name",
  link: "it is a link: change the file it leads to",
  beyond: "it is behind a link, or inside a file",
  other: "what is there is not a file",
};

/** The ones of `paths` that git would leave out of a commit. */
function ignoredBy(cwd: string, paths: string[]): Set<string> {
  if (paths.length === 0) return new Set();
  // Its exit code is 1 when none is ignored.
  const run = spawnSync("git", ["check-ignore", "-z", "--stdin"], {
    cwd,
    input: paths.join("\0"),
    encoding: "utf8",
  });
  return new Set((run.stdout ?? "").split("\0").filter(Boolean));
}

/**
 * What `edits` make of the project, on the files' real text: `seen` is what the turn started
 * from, and the agent had it with its secrets hidden. The tests it runs and what is written to
 * disk both come from here, so what was tested is what is written.
 */
export function draftOf(cwd: string, edits: ProposedEdit[], seen: Record<string, string>): Draft {
  const pending = edits.filter((edit) => edit.status === "pending");
  // The last edit to a file wins, since each builds on the one before.
  const last = new Map(restoreRedacted(pending, seen).map((edit) => [edit.path, edit]));
  const changes = [...last.values()].filter(
    (edit) => (edit.deleted ? null : edit.newText) !== (seen[edit.path] ?? null),
  );
  const look = lookIn(cwd);
  const isNew = ({ path, movedFrom }: ProposedEdit) =>
    seen[path] === undefined &&
    // On a Mac or on Windows, a file that only got another case is found at its new name.
    movedFrom?.toLowerCase() !== path.toLowerCase();
  const ignored = ignoredBy(
    cwd,
    changes.filter((edit) => isNew(edit) && look(edit.path) === "nothing").map((e) => e.path),
  );
  // An edit that would lose a hidden value is not written, and then neither is one that takes a
  // value out: it may be the same value, on its way there.
  const losing = changes.some(losesValue);
  const hides = (path: string) => redactSecrets(seen[path]!, path) !== seen[path];
  const refused = new Map<string, string>();
  const held = new Map<string, string>();
  for (const edit of changes) {
    if (edit.deleted) continue;
    const { path } = edit;
    const kind = look(path);
    const never = refusedReason(path) ?? (ignored.has(path) ? "git ignores it" : null);
    if (never) refused.set(path, never);
    else if (losesValue(edit)) held.set(path, LOSES);
    else if (losing && takesValue(edit)) held.set(path, TAKES);
    else if (kind !== "nothing" && (kind !== "file" || isNew(edit)))
      held.set(path, IN_THE_WAY[kind]);
  }
  const movedTo = new Map(changes.map((edit) => [edit.movedFrom, edit.path]));
  for (const { path, deleted } of changes) {
    if (!deleted) continue;
    const never = refusedReason(path);
    const to = movedTo.get(path);
    const stays = `it stays, since ${to} is not written`;
    if (never) refused.set(path, never);
    else if (to !== undefined && refused.has(to)) refused.set(path, stays);
    else if (to !== undefined && held.has(to)) held.set(path, stays);
    else if (to === undefined && losing && hides(path)) held.set(path, TAKES);
  }
  // The edits that would lose a value come first: they are why the others wait.
  const first = ({ reason }: Refused) => Number(reason !== LOSES);
  const listed = (from: Map<string, string>): Refused[] =>
    [...from].map(([path, reason]) => ({ path, reason })).sort((a, b) => first(a) - first(b));
  return {
    texts: new Map(
      changes
        .filter(({ path }) => !refused.has(path) && !held.has(path))
        .map((edit) => [edit.path, edit.deleted ? null : edit.newText]),
    ),
    refused: listed(refused),
    held: listed(held),
  };
}

/** The text of a script that can be run as it is, or null for any other file. */
function scriptText(path: string): string | null {
  try {
    const file = lstatSync(path);
    return file.isFile() && file.mode & 0o100 ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

/**
 * Puts a draft's texts under `dir`, what goes first: it can be the same file, under another case.
 * A script that moves can still be run in its new place. It is told by its text, or by its name
 * when the text changed on the way.
 */
export function writeTexts(dir: string, texts: Map<string, string | null>): void {
  const name = (path: string) => basename(path).toLowerCase();
  const scripts = new Set<string>();
  for (const [path, text] of texts) {
    if (text !== null) continue;
    const script = scriptText(join(dir, path));
    if (script !== null) scripts.add(name(path)).add(script);
    rmSync(join(dir, path), { force: true });
  }
  for (const [path, text] of texts) {
    if (text === null) continue;
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    // The mode is for a file that is new: one that is there keeps its own.
    const mode = scripts.has(name(path)) || scripts.has(text) ? 0o777 : 0o666;
    writeFileSync(join(dir, path), text, { mode });
  }
}
