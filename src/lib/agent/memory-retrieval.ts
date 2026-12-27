import { askedWords, averageLength, bm25, rarity, wordsOf, type Words } from "../indexer/search.ts";
import { activeContext, CONTEXT_LIMIT, type MemoryNote } from "./project-memory.ts";

/**
 * What a run is about: its words, or those and the files closest to it. The files are looked
 * for only when there are more notes than fit.
 */
export type MemoryTask = string | { text: string; files: () => string[] };

/**
 * What a note scores besides its share of the task's words. Tuned on half of
 * `scripts/memory-questions.ts` and on past fixes of this project. Close to these values it
 * made no difference.
 */
const NAMES_FILE = 0.5;
/** Barely more than nothing: it decides only between notes that say as little about the task. */
const LASTING = 0.05;

/** Decisions and conventions hold for more than the task they came from. */
const lasts = ({ kind }: MemoryNote) => kind === "Decision" || kind === "Convention";

/** Whether a note names this file or folder, not just one whose path begins or ends like it. */
function names(text: string, path: string): boolean {
  for (let at = text.indexOf(path); path && at >= 0; at = text.indexOf(path, at + 1)) {
    // Allow a leading ./ only at a boundary, never inside old/./src.
    const start = at >= 2 && text.slice(at - 2, at) === "./" ? at - 2 : at;
    if (/[\p{L}\p{N}_./-]/u.test(text.charAt(start - 1))) continue;
    // A sentence can end in "file.ts." but "file.ts.bak" is another file.
    if (!/^(?:\.?[\p{L}\p{N}_-])/u.test(text.slice(at + path.length))) return true;
  }
  return false;
}

/**
 * Enabled, already project-scoped notes, the closest to the task first: the ones that share
 * its rare words, or name a file it is about. Between equals, the newer one. Never grants
 * permissions.
 */
export function rankMemory(notes: MemoryNote[], task: MemoryTask): MemoryNote[] {
  const { text, files } = typeof task === "string" ? { text: task, files: () => [] } : task;
  const read = notes
    .filter((note) => note.enabled && !note.archived)
    .map((note): Words & { note: MemoryNote } => ({ note, ...wordsOf(note.text) }));
  const asked = askedWords(text, rarity(read));
  const all = [...asked.values()].reduce((sum, says) => sum + says, 0);
  const average = averageLength(read);
  const about = [
    ...new Set(files().map((path) => path.replaceAll("\\", "/").replace(/^\.\//, ""))),
  ];
  return read
    .map(({ note, ...words }, index) => {
      let score = all ? bm25(asked, words, average, 0.5) / all : 0;
      if (about.length) {
        const normalized = note.text.replaceAll("\\", "/");
        if (about.some((path) => names(normalized, path))) score += NAMES_FILE;
      }
      if (lasts(note)) score += LASTING;
      return { note, index, score };
    })
    .sort((a, b) => b.score - a.score || b.index - a.index)
    .map(({ note }) => note);
}

/** The notes for one run: all of them while they fit, and else those closest to its task. */
export function selectMemory(notes: MemoryNote[], task: MemoryTask, limit = CONTEXT_LIMIT) {
  const budget = Number.isFinite(limit)
    ? Math.max(0, Math.min(CONTEXT_LIMIT, Math.floor(limit)))
    : 0;
  // Redact and serialize each active note once for both budgeting and output.
  const entries = new Map<MemoryNote, string>();
  let total = 1;
  for (const note of notes) {
    const encoded = activeContext([note]);
    if (!encoded) continue;
    entries.set(note, encoded.slice(1, -1));
    total += encoded.length - 1;
  }
  if (!entries.size || !budget) return { context: "", noteIds: [] as string[] };
  const selected: MemoryNote[] = [];
  let used = 1;
  for (const note of rankMemory(
    notes,
    total <= budget && typeof task === "object" ? task.text : task,
  )) {
    const length = entries.get(note)!.length + 1;
    if (used + length > budget) continue;
    used += length;
    selected.push(note);
  }
  // Decisions and conventions are read first.
  selected.sort((a, b) => Number(lasts(b)) - Number(lasts(a)));
  const context = selected.length ? `[${selected.map((note) => entries.get(note)).join(",")}]` : "";
  return { context, noteIds: selected.map((note) => note.id) };
}

export function retrieveMemory(
  notes: MemoryNote[],
  task: MemoryTask,
  limit = CONTEXT_LIMIT,
): string {
  return selectMemory(notes, task, limit).context;
}
