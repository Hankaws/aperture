import type { MemoryNote } from "./project-memory.ts";

type Candidate = Pick<MemoryNote, "kind" | "text">;
export type MemoryAssessment = {
  status: "new" | "duplicate" | "review";
  relatedIds: string[];
};

function normalize(text: string): string {
  return text.normalize("NFC").toLowerCase().trim().replace(/\s+/gu, " ");
}

function words(text: string): Set<string> {
  return new Set(normalize(text).match(/[\p{L}\p{N}_-]+/gu) ?? []);
}

function similarity(a: Set<string>, b: Set<string>): number {
  const union = new Set([...a, ...b]);
  if (!union.size) return 0;
  return [...a].filter((word) => b.has(word)).length / union.size;
}

/** Advisory only. Related text is not proof of a contradiction.
 * Never changes notes, permissions, or approval state.
 */
export function assessMemory(candidate: Candidate, notes: readonly MemoryNote[]): MemoryAssessment {
  const normalized = normalize(candidate.text);
  const duplicates = notes.filter(
    (n) => n.kind === candidate.kind && normalize(n.text) === normalized,
  );
  if (duplicates.length) return { status: "duplicate", relatedIds: duplicates.map((n) => n.id) };
  const tokens = words(candidate.text);
  const related = notes.filter(
    (n) =>
      n.kind === candidate.kind && tokens.size >= 3 && similarity(tokens, words(n.text)) >= 0.6,
  );
  return { status: related.length ? "review" : "new", relatedIds: related.map((n) => n.id) };
}
