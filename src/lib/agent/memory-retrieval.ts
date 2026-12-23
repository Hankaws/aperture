import { activeContext, CONTEXT_LIMIT, type MemoryNote } from "./project-memory.ts";

function tokens(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu) ?? []);
}

/** Rank enabled, already project-scoped notes. Never grant permissions. */
export function rankMemory(notes: MemoryNote[], task: string): MemoryNote[] {
  const query = tokens(task);
  return notes
    .filter((n) => n.enabled && !n.archived)
    .map((note, index) => {
      const words = tokens(note.text);
      let score = 0;
      for (const word of query) if (words.has(word)) score++;
      return { note, index, score };
    })
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .map((x) => x.note);
}

/** Keep decisions and conventions even when their vocabulary differs from the task. */
export function selectMemory(notes: MemoryNote[], task: string, limit = CONTEXT_LIMIT) {
  const budget = Number.isFinite(limit)
    ? Math.max(0, Math.min(CONTEXT_LIMIT, Math.floor(limit)))
    : 0;
  const ranked = rankMemory(notes, task);
  const mandatory = ranked.filter((n) => n.kind === "Decision" || n.kind === "Convention");
  const optional = ranked.filter((n) => n.kind !== "Decision" && n.kind !== "Convention");
  const selected: MemoryNote[] = [];
  for (const note of [...mandatory, ...optional]) {
    if (activeContext([...selected, note]).length <= budget) selected.push(note);
  }
  return { context: activeContext(selected), noteIds: selected.map((note) => note.id) };
}

export function retrieveMemory(notes: MemoryNote[], task: string, limit = CONTEXT_LIMIT): string {
  return selectMemory(notes, task, limit).context;
}
