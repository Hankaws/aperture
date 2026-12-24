import { selectMemory, type MemoryTask } from "./memory-retrieval.ts";
import { CONTEXT_LIMIT, type MemoryNote } from "./project-memory.ts";

type ContextEntry = { category: MemoryNote["kind"]; note: string };

export type MemoryContextPreview = {
  entries: (ContextEntry & { id: string })[];
  characters: number;
  excluded: { disabled: number; archived: number; budget: number };
};

/** Use the same ordered, redacted JSON that retrieval would emit for this
 * snapshot. No database writes, model call, permission changes or usage counts.
 */
export function previewMemoryContext(
  notes: MemoryNote[],
  task: MemoryTask,
  limit = CONTEXT_LIMIT,
): MemoryContextPreview {
  const { context, noteIds } = selectMemory(notes, task, limit);
  // The serializer omits IDs from model context. Reattach them only as UI keys.
  const entries: ContextEntry[] = context ? JSON.parse(context) : [];
  const selected = new Set(noteIds);
  const excluded = { disabled: 0, archived: 0, budget: 0 };
  for (const note of notes) {
    if (note.archived) excluded.archived++;
    else if (!note.enabled) excluded.disabled++;
    else if (!selected.has(note.id)) excluded.budget++;
  }
  return {
    entries: entries.map((entry, index) => ({ ...entry, id: noteIds[index]! })),
    characters: context.length,
    excluded,
  };
}
