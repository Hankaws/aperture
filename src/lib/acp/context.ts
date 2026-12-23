/** What goes to an agent on someone else's server beside its task: the project as the person sees it, and what was said. */
import type { AgentInput } from "../agent/types.ts";
import { sanitizeFileMap } from "../security/redact.ts";
import { lastEdits } from "../workspace/edits.ts";
import { mergeEdits } from "../workspace/preview-check.ts";
import type { ProposedEdit } from "../workspace/types.ts";
import type { AcpProject } from "./files.ts";

/**
 * The files with the changes that wait for Apply already made, as Aperture's own agent gets them:
 * one that started from the applied text would drop the change it follows up on. Those changes come
 * with their real text, so what is hidden from an agent is hidden here.
 */
export function projectOf({ files, leftOut, pendingEdits = [] }: AgentInput): AcpProject {
  const waiting = lastEdits(pendingEdits);
  const applied = Object.fromEntries(files.map(({ path, content }) => [path, content]));
  return { files: sanitizeFileMap(mergeEdits(applied, waiting)), leftOut, waiting };
}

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
