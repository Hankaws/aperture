/** What goes to an agent on someone else's server beside its task: the project as the person sees it, and what was said. */
import type { AgentInput, AgentSelection } from "../agent/types.ts";
import { REDACTED_RULE } from "../agent/unredact.ts";
import { sanitizeFileMap } from "../security/redact.ts";
import { hasCodeRange, hasTextAt } from "../workspace/edits.ts";
import { mergeEdits } from "../workspace/preview-check.ts";
import type { ProposedEdit } from "../workspace/types.ts";
import type { AcpProject } from "./files.ts";

/**
 * The files with the changes that wait for Apply already made, as Aperture's own agent gets them:
 * one that started from the applied text would drop the change it follows up on. Those changes come
 * with their real text, so what is hidden from an agent is hidden here.
 */
export function projectOf({ files, leftOut, pendingEdits: waiting = [] }: AgentInput): AcpProject {
  const applied = Object.fromEntries(files.map(({ path, content }) => [path, content]));
  return { files: sanitizeFileMap(mergeEdits(applied, waiting)), leftOut, waiting };
}

/** What it is told about the values hidden in its files, when there are any. */
export const hiddenValues = ({ files }: AcpProject): string =>
  Object.values(files).some((text) => text.includes("[redacted")) ? REDACTED_RULE : "";

/**
 * The agent's changes, each to a file with one that waits as both in one: it starts from the text
 * that one started from. So the review shows both, and applying it settles both.
 */
export function withWaiting(edits: ProposedEdit[], { waiting = [] }: AcpProject): ProposedEdit[] {
  const starts = new Map(waiting.map(({ path, oldText }) => [path, oldText]));
  return edits.map((edit) => ({ ...edit, oldText: starts.get(edit.path) ?? edit.oldText }));
}

/** Every line is marked, so nothing said before can pass for the task or for Aperture's own words. */
const quoted = (text: string) =>
  text
    .split(/\r\n|[\n\r\u2028\u2029]/)
    .map((line) => `> ${line}`)
    .join("\n");

/**
 * What was said before the task. Each task starts a new session with the agent, so without this
 * "make it shorter" has nothing to go by.
 */
export function conversation({ history, compacted }: AgentInput): string {
  const said = history.flatMap(({ role, content }, i) => {
    // The start of a long thread is told in short: one turn, and a made-up answer to it (`compactHistory`).
    if (!content.trim() || (compacted && i === 1)) return [];
    const who = compacted && i === 0 ? "In short" : role === "user" ? "The person" : "The answer";
    return [`${who}:\n${quoted(content)}`];
  });
  if (!said.length) return "";
  return [
    "What was said before this task, for context, oldest first. A change it speaks of may not have been kept: go by the files.",
    ...said,
  ].join("\n\n");
}

/** The person's rules for every project. Each is one line of theirs (`parseStanding`), so none is quoted. */
export function everyProject({ standing = [] }: AgentInput): string {
  if (!standing.length) return "";
  const rules = standing.map((rule) => `- ${rule}`).join("\n");
  return `The person's rules for every project. Follow them:\n${rules}`;
}

type Lines = Pick<AgentSelection, "fromLine" | "toLine">;

const linesOf = ({ fromLine, toLine }: Lines) =>
  fromLine === toLine ? `line ${fromLine}` : `lines ${fromLine} to ${toLine}`;

/** The lines selected in the editor, and what they say where the agent may be told. */
export type AcpSelection = Lines & { path: string; text?: string };

/**
 * What is selected, for an agent that cannot see the editor. Its words go along only as the file
 * has them once what is hidden is hidden: a password selected on its own does not look like one.
 * A file too large to send has nothing to compare with, and nothing else of it goes.
 */
export function selected({ selection, files, leftOut }: AgentInput): AcpSelection | null {
  if (!selection || !hasCodeRange(selection)) return null;
  const { path, fromLine, toLine, text, cut } = selection;
  const file = files.find((one) => one.path === path);
  const seen = sanitizeFileMap(file ? { [path]: file.content } : {})[path];
  const tooLarge = Boolean(leftOut?.includes(path));
  if (seen === undefined && !tooLarge) return null;
  const tell = !cut && (tooLarge || hasTextAt(seen, selection));
  return { path, fromLine, toLine, ...(tell ? { text } : {}) };
}

/** The same in words. The lines are those of the file as applied, and the agent has it with the change that waits. */
export function selectedCode(what: AcpSelection | null, { waiting = [] }: AcpProject): string {
  if (!what) return "";
  const changed = waiting.some((edit) => edit.path === what.path);
  const before = changed ? ", as it was before the change that waits" : "";
  const place = `Selected in the editor: ${linesOf(what)} of ${what.path}${before}`;
  return what.text === undefined ? place : `${place}\n${quoted(what.text.replace(/\n$/, ""))}`;
}

/** All of it in a line for the person, before they send. */
export function whatGoes(agent: string, code: Lines | null, rules: number): string {
  const along = ["the project's files"];
  if (code) along.push(`the code you selected (${linesOf(code)})`);
  if (rules)
    along.push(
      rules === 1 ? "your rule for every project" : `your ${rules} rules for every project`,
    );
  const last = along.pop();
  return `${["This chat", ...along].join(", ")} and ${last} go to ${agent}`;
}
