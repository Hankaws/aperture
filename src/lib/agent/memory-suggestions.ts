import { assessMemory } from "./memory-intelligence.ts";
import type { ChatMessage } from "../workspace/types.ts";
import { isSecretPath, redactSecrets } from "../security/redact.ts";
import { ruleFromFailure } from "../workspace/lessons.ts";
import { memoryNotes, type MemoryNote, type ProjectMemory } from "./project-memory.ts";

export type Suggestion = Pick<MemoryNote, "kind" | "text"> & { reason: string };
function clean(value: string) {
  const line = value.trim().replace(/\s+/g, " ");
  if (
    line.length < 8 ||
    line.length > 420 ||
    redactSecrets(line) !== line ||
    /\[redacted|-----BEGIN|\x60\x60\x60/i.test(line)
  )
    return "";
  return line;
}
function signature(detail: string) {
  return detail
    .trim()
    .toLowerCase()
    .replace(/:\d+(?::\d+)?\b/g, ":#")
    .replace(/\s+/g, " ");
}

// Suggestions are computed locally from completed replies. Neither raw check logs
// nor file contents are candidates for the proposed note.
export function suggestMemory(messages: ChatMessage[], projectId: string): Suggestion | null {
  const last = messages.at(-1);
  if (
    !last ||
    last.role !== "assistant" ||
    last.memoryProjectId !== projectId ||
    last.memorySuggestionState ||
    last.failed ||
    last.status ||
    last.awaitingBuild ||
    last.question ||
    last.sandboxApproval ||
    last.mcpCalls?.some((c) => c.status === "pending")
  )
    return null;
  const report = last.verify;
  if (report?.status === "failed") {
    const rule = ruleFromFailure(report.detail);
    if (!rule) return null;
    const prior = messages
      .slice(0, -1)
      .some(
        (m) =>
          m.role === "assistant" &&
          m.memoryProjectId === projectId &&
          !m.failed &&
          m.id !== last.id &&
          m.verify?.status === "failed" &&
          m.verify.script === report.script &&
          signature(m.verify.detail) === signature(report.detail),
      );
    if (!prior) return null;
    const script = report.script && /^[a-z0-9:_-]{1,60}$/i.test(report.script) ? report.script : "";
    return {
      kind: "Failure",
      reason: "The same check failed on two project turns.",
      text: script ? `The ${script} check has failed repeatedly. ${rule}` : rule,
    };
  }
  const edits = (last.edits ?? []).filter(
    (e) => !isSecretPath(e.path) && !e.path.startsWith(".aperture/"),
  );
  if (last.edits?.some((e) => e.status === "rejected")) return null;
  if (report?.status === "passed" && edits.length && edits.every((e) => e.status === "applied")) {
    const fix = edits.find(
      (e) =>
        report.rechecked ||
        last.autoFixed ||
        /\b(?:fix(?:ed|es|ing)?|repair(?:ed)?|resolve[ds]?|prevent(?:ed|s)?)\b/i.test(
          e.description,
        ),
    );
    if (fix) {
      const description = clean(fix.description);
      const text = clean(`${fix.path} — ${description}`);
      if (description && text)
        return { kind: "Solution", reason: "You kept the change and its check passed.", text };
    }
  }
  if (edits.some((e) => e.status !== "applied")) return null;
  let fenced = false;
  for (const line of last.content.split("\n")) {
    if (/^\s*(?:\x60\x60\x60|~~~)/.test(line)) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match =
      /^\s*(?:[-*] )?(?:\*\*)?(?:Architecture decision|Project convention):(?:\*\*)?\s+(.+)$/i.exec(
        line,
      );
    if (!match) continue;
    const text = clean(match[1]!);
    if (text)
      return {
        kind: /project convention/i.test(line) ? "Convention" : "Decision",
        text,
        reason: "Composer identified a project design choice.",
      };
  }
  return null;
}

export function approvedMemory(
  current: ProjectMemory,
  draft: Pick<MemoryNote, "text" | "kind">,
): ProjectMemory {
  const normalized = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  if (
    assessMemory(draft, current.notes).status === "duplicate" ||
    current.notes.some((n) => normalized(n.text) === normalized(draft.text))
  )
    throw new Error("This note already exists. Check project memory in Settings.");
  const result = memoryNotes.safeParse([
    ...current.notes,
    {
      id: crypto.randomUUID(),
      kind: draft.kind,
      text: draft.text,
      enabled: true,
      origin: "suggestion",
    },
  ]);
  if (!result.success)
    throw new Error(result.error.issues[0]?.message ?? "Check the note before saving.");
  return { revision: current.revision, notes: result.data };
}

export type MemoryReview = {
  revision: number;
  draft: Pick<MemoryNote, "kind" | "text">;
  related: MemoryNote[];
};

/** Recheck against freshly loaded memory before accepting a related note.
 * A confirmation applies to one draft and one saved revision only.
 */
export function prepareMemoryApproval(
  current: ProjectMemory,
  draft: Pick<MemoryNote, "kind" | "text">,
  confirmed?: MemoryReview | null,
): { status: "review"; review: MemoryReview } | { status: "ready"; memory: ProjectMemory } {
  const memory = approvedMemory(current, draft);
  const assessment = assessMemory(draft, current.notes);
  const related = current.notes.filter((note) => assessment.relatedIds.includes(note.id));
  if (
    assessment.status === "review" &&
    (!confirmed ||
      confirmed.revision !== current.revision ||
      confirmed.draft.kind !== draft.kind ||
      confirmed.draft.text !== draft.text)
  ) {
    return {
      status: "review",
      review: { revision: current.revision, draft: { ...draft }, related },
    };
  }
  return { status: "ready", memory };
}
