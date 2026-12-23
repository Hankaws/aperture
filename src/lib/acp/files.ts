/** A project as an agent on someone else's server reads and writes it, by the protocol's own requests. */
import { isRecord } from "../guards.ts";
import { leftOutRefusal, MAX_AGENT_FILES, MAX_AGENT_TOTAL_CHARS } from "../security/agent-files.ts";
import { isSecretPath, safeRelPath } from "../security/redact.ts";
import type { ProposedEdit } from "../workspace/types.ts";

const READ = "fs/read_text_file";
const WRITE = "fs/write_text_file";
/** A full project, eight times over. */
const MAX_READ_CHARS = 8 * MAX_AGENT_TOTAL_CHARS;
const INVALID_PARAMS = -32602;
const RESOURCE_NOT_FOUND = -32002;

/** What the agent was sent, and what of the project it was not. */
export type AcpProject = {
  files: Record<string, string>;
  leftOut?: string[];
  /** Changes that wait for Apply, one a file. `files` has them already. */
  waiting?: ProposedEdit[];
};

/** A reply to the agent, without its id. */
type FileAnswer = { result: { content?: string } } | { error: { code: number; message: string } };

/** What a change comes to in Ask mode. */
export const askOnly = (path: string) => `Not staged: ${path}. Ask mode does not edit.`;

/** Why a file an agent changed is not staged, or null when it may be. */
export function pathRefusal(path: string, leftOut?: string[]): string | null {
  const safe = safeRelPath(path);
  if (!safe) return `Not staged: ${path.slice(0, 120)} is outside the project.`;
  if (isSecretPath(safe))
    return `Not staged: ${safe} is a secrets file, which Aperture does not keep.`;
  return leftOutRefusal(new Set(leftOut), safe);
}

/**
 * Answers the agent's requests for files, and says what it does. What it writes is kept here, where
 * it can read it back, and is staged when the run ends: the project itself changes only when the
 * person applies it.
 */
export function openProject(
  { files, leftOut = [] }: AcpProject,
  mayWrite: boolean,
  say: (text: string) => void,
) {
  const now = new Map(Object.entries(files));
  const wrote = new Set<string>();
  /** Why files were not written, for the person: the agent may not pass it on. */
  const refused = new Map<string, string>();
  let toRead = MAX_READ_CHARS;

  const no = (message: string, code = INVALID_PARAMS): FileAnswer => ({ error: { code, message } });
  const refusal = (raw: string, path: string) =>
    pathRefusal(raw, leftOut) ??
    ([...now.keys()].some((known) => known.startsWith(`${path}/`))
      ? `Not staged: ${path} is a folder.`
      : null);

  function read(raw: string, path: string, line: unknown, limit: unknown): FileAnswer {
    const why = refusal(raw, path);
    if (why) return no(why.replace("staged", "read"));
    const text = now.get(path);
    if (text === undefined)
      return no(`Resource not found: ${path} does not exist in this project.`, RESOURCE_NOT_FOUND);
    const lines = text.split(/(?<=\n)/);
    const from = Math.max(1, typeof line === "number" ? line : 1) - 1;
    if (from >= lines.length) return no(`Not read: ${path} ends at line ${lines.length}.`);
    const to = from + (typeof limit === "number" ? limit : lines.length);
    const content = lines.slice(from, to).join("");
    toRead -= content.length;
    if (toRead < 0) return no("Not read: this run has read as much as a run may.");
    say(`Reading ${path}…`);
    return { result: { content } };
  }

  function write(raw: string, path: string, content: string): FileAnswer {
    let why = refusal(raw, path);
    if (!mayWrite) why = askOnly(path);
    else if (!why && !now.has(path) && now.size + leftOut.length >= MAX_AGENT_FILES)
      why = `Not staged: ${path}. A project holds at most ${MAX_AGENT_FILES} files.`;
    if (why) {
      refused.set(path, why);
      return no(why);
    }
    now.set(path, content);
    wrote.add(path);
    say(`Writing ${path}…`);
    return { result: {} };
  }

  return {
    refused,
    /** The files the agent wrote, as it left them. */
    written: () => new Map([...wrote].map((path) => [path, now.get(path)!])),
    /** Null when the request is not about a file. */
    answer(method: string, params: unknown): FileAnswer | null {
      if (method !== READ && method !== WRITE) return null;
      const { path: raw, content, line, limit } = isRecord(params) ? params : {};
      const known = typeof raw === "string" && raw;
      if (!known) return no(`${method} needs a path${method === WRITE ? " and content" : ""}.`);
      const path = safeRelPath(raw) ?? raw.slice(0, 120);
      if (method === READ) return read(raw, path, line, limit);
      if (typeof content !== "string") return no(`${WRITE} needs a path and content.`);
      return write(raw, path, content);
    },
  };
}

/**
 * The project's files by name, to go with the task. The protocol has no request for a
 * list, and an agent made with its official kit never sees the files sent beside the task.
 * The names are relative: a bridge may keep the files in another folder than `/`.
 */
export function listFiles(
  { files, leftOut = [], waiting = [] }: AcpProject,
  open?: string | null,
): string {
  const paths = Object.keys(files);
  if (!paths.length) return "";
  const named = (what: string, which: string[]) =>
    which.length > 0 && `${what}: ${which.join(", ")}`;
  const waits = (removed: boolean) =>
    waiting.filter((edit) => Boolean(edit.deleted) === removed).map((edit) => edit.path);
  return [
    ["The project's files, relative to your working directory:", ...paths].join("\n"),
    open && paths.includes(open) && `Open in the editor: ${open}`,
    named("Changed already, though the person has yet to apply it", waits(false)),
    named("Removed already, though the person has yet to apply it", waits(true)),
    named("Too large to open", leftOut),
  ]
    .filter(Boolean)
    .join("\n\n");
}
