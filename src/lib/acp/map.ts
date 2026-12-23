import { normalizePlan } from "../workspace/plan.ts";
import { safeRelPath } from "../security/redact.ts";
import type { PlanEntry, ProposedEdit, ToolTrace } from "../workspace/types.ts";
import type { AgentStreamEvent } from "../agent/events.ts";
import { openProject, pathRefusal, type AcpProject } from "./files.ts";
import type { AcpContentBlock, AcpSessionUpdate, AcpToolCallUpdate } from "./protocol";

function textOf(block: AcpContentBlock | undefined): string {
  if (!block) return "";
  if (block.type === "text" && typeof block.text === "string") return block.text;
  if (typeof (block as { text?: unknown }).text === "string")
    return (block as { text: string }).text;
  return "";
}

/** One change an agent reported: the whole file, or only the lines it replaced. */
type AgentDiff = { path: string; oldText?: string | null; newText: string; description?: string };

/** More changes than any real run makes; each one is a search through a file. */
const MAX_CHANGES = 1000;

function diffsOf(blocks: AcpContentBlock[] | undefined): AgentDiff[] {
  if (!Array.isArray(blocks)) return [];
  return blocks.flatMap((block) =>
    block?.type === "diff" && typeof block.path === "string" && typeof block.newText === "string"
      ? [
          {
            path: block.path,
            oldText: typeof block.oldText === "string" ? block.oldText : null,
            newText: block.newText,
          },
        ]
      : [],
  );
}

/**
 * The agent's changes, in order, as one staged edit per file. Applying an edit
 * writes its `newText` as the whole file, but agents such as Claude Code report
 * only the lines they replaced, so those are placed in the file here. A change
 * that does not fit in exactly one place is refused rather than guessed at.
 * `oldText` is always the file as the agent was sent it, so the diff shown is the
 * change made, and lines hidden from the agent can be put back (`restoreRedacted`).
 *
 * A file the agent `wrote` itself is as it left it. What it reports of that file
 * is the same change again, and making it twice would double the lines it added.
 */
export function stageDiffs(
  diffs: AgentDiff[],
  { files, leftOut }: AcpProject,
  wrote = new Map<string, string>(),
): { edits: ProposedEdit[]; refused: string[] } {
  const staged = new Map<string, { text: string; description: string }>();
  for (const [path, text] of wrote) staged.set(path, { text, description: `Edit ${path}` });
  const refused = new Set<string>();
  if (diffs.length > MAX_CHANGES)
    refused.add(`Not staged: changes after the first ${MAX_CHANGES}.`);
  for (const diff of diffs.slice(0, MAX_CHANGES)) {
    const refusal = pathRefusal(diff.path, leftOut);
    if (refusal) {
      refused.add(refusal);
      continue;
    }
    const path = safeRelPath(diff.path)!;
    if (wrote.has(path)) continue;
    const now = staged.get(path)?.text ?? files[path];
    let text = diff.newText;
    if (diff.oldText && diff.oldText !== now && diff.oldText !== files[path]) {
      if (now === undefined) {
        refused.add(`Not staged: ${path} is not in the project, so its change has no place.`);
        continue;
      }
      const at = now.indexOf(diff.oldText);
      if (at < 0 || now.indexOf(diff.oldText, at + 1) >= 0) {
        refused.add(
          `Not staged: a change to ${path} matches ${at < 0 ? "nothing" : "more than one place"} in the file.`,
        );
        continue;
      }
      text = now.slice(0, at) + diff.newText + now.slice(at + diff.oldText.length);
    }
    staged.set(path, { text, description: diff.description ?? `Edit ${path}` });
  }
  const edits = [...staged].flatMap(([path, { text, description }], i) =>
    text === files[path]
      ? []
      : [
          {
            id: `acp_${i + 1}_${path}`,
            path,
            oldText: files[path] ?? "",
            newText: text,
            description,
            status: "pending" as const,
          },
        ],
  );
  return { edits, refused: [...refused] };
}

function isTool(update: AcpSessionUpdate): update is AcpToolCallUpdate {
  return update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update";
}

export type AcpMapped = {
  text: string;
  plan: PlanEntry[];
  traces: ToolTrace[];
  edits: ProposedEdit[];
  /** Changes that were not staged, and why. */
  refused: string[];
};

/**
 * Follows a run through its session/update notifications. What the agent says,
 * plans and does goes to `emit` as each one is added. Its changes are staged at
 * the end: until then one may still be replaced, or fail.
 */
export function followRun(
  project: AcpProject,
  emit: (event: AgentStreamEvent) => void,
  mayWrite = true,
) {
  const opened = openProject(project, mayWrite, (text) => emit({ type: "status", text }));
  let text = "";
  let plan: PlanEntry[] = [];
  const traces = new Map<string, ToolTrace>();
  /** Each tool call's own changes: a later update replaces them, a failed call has none. */
  const changes = new Map<string, AgentDiff[]>();
  /** All that was said of each tool call: an update names only what is new. */
  const calls = new Map<string, AcpToolCallUpdate>();
  /** Calls the agent asked about first, and has not said are done. */
  const asked = new Set<string>();

  function add(update: AcpSessionUpdate) {
    if (update.sessionUpdate === "agent_message_chunk") {
      const delta = textOf(update.content);
      if (!delta) return;
      text += delta;
      emit({ type: "text", delta });
      return;
    }
    if (update.sessionUpdate === "agent_thought_chunk") {
      const thought = textOf(update.content).trim();
      if (thought) emit({ type: "status", text: thought.slice(0, 80) });
      return;
    }
    if (update.sessionUpdate === "plan") {
      plan = normalizePlan(update.entries);
      emit({ type: "plan", entries: plan });
      return;
    }
    if (!isTool(update)) return;

    const id = update.toolCallId;
    const news = Object.fromEntries(Object.entries(update).filter(([, value]) => value != null));
    calls.set(id, { ...calls.get(id), ...news } as AcpToolCallUpdate);
    if (update.status === "completed") asked.delete(id);
    const failed = update.status === "failed";
    const path = update.locations?.[0]?.path;
    let trace = traces.get(id);
    if (trace) {
      // An agent may name the file only once it has worked out what to do.
      if (update.title) trace.name = update.title;
      if (path) trace.args = { path };
    } else if (update.sessionUpdate === "tool_call") {
      const name = update.title || update.kind || "tool";
      trace = { id, name, args: path ? { path } : {}, resultPreview: "running", ms: 0 };
      traces.set(id, trace);
      emit({ type: "trace", trace: { ...trace } });
      emit({ type: "status", text: `${name}…` });
    }
    if (trace && update.status) trace.resultPreview = update.status;

    const next = diffsOf(update.content);
    if (failed) changes.delete(id);
    // An update that only says "done" leaves the change it reported before.
    else if (next.length > 0) changes.set(id, next);
  }

  /**
   * The agent asks before it takes this step. All that is known of the step comes back. What
   * it would change counts only once the agent says that it is done.
   */
  function ask(call: AcpToolCallUpdate): AcpToolCallUpdate {
    const id = call.toolCallId;
    add({ ...call, sessionUpdate: traces.has(id) ? "tool_call_update" : "tool_call" });
    asked.add(id);
    return calls.get(id)!;
  }

  function end(): AcpMapped {
    const wrote = opened.written();
    const undone = [...asked].flatMap((id) => changes.get(id) ?? []);
    for (const id of asked) changes.delete(id);
    const { edits, refused } = stageDiffs([...changes.values()].flat(), project, wrote);
    const paths = new Set(undone.map(({ path }) => safeRelPath(path) ?? path.slice(0, 120)));
    for (const path of wrote.keys()) paths.delete(path);
    return {
      text,
      plan,
      // Every finished step is drawn with a tick, so a failed one says it in words.
      traces: [...traces.values()].map((trace) =>
        trace.resultPreview === "failed" ? { ...trace, name: `${trace.name} (failed)` } : trace,
      ),
      edits,
      refused: [
        ...new Set([
          ...[...paths].map(
            (path) => `Not staged: ${path}. The agent asked, then never said it was done.`,
          ),
          ...opened.refused.values(),
          ...refused,
        ]),
      ],
    };
  }

  return { add, ask, file: opened.answer, end };
}

/** The whole files a bridge may answer with instead: `{ text, edits: [{ path, newText }] }`. */
export function legacyEdits(raw: unknown, project: AcpProject) {
  const rows = Array.isArray(raw) ? (raw as Array<Partial<AgentDiff> | null>) : [];
  return stageDiffs(
    rows.flatMap((row) =>
      typeof row?.path === "string" && typeof row.newText === "string"
        ? [
            {
              path: row.path,
              newText: row.newText,
              oldText: typeof row.oldText === "string" ? row.oldText : null,
              ...(typeof row.description === "string" ? { description: row.description } : {}),
            },
          ]
        : [],
    ),
    project,
  );
}
