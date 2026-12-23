import { z } from "zod";
import { assessMemory } from "./memory-intelligence.ts";
import { MAX_NOTES, memoryNotes, type MemoryNote, type ProjectMemory } from "./project-memory.ts";

/** Room for the most notes a project may have, also when every character of them is escaped. */
export const MEMORY_BACKUP_MAX_BYTES = 512 * 1024;
export const BACKUP_TOO_LARGE = `Backup exceeds the ${MEMORY_BACKUP_MAX_BYTES / 1024} KiB file limit.`;
const backupSchema = z
  .object({
    format: z.literal("aperture.project-memory"),
    version: z.literal(1),
    sourceRevision: z.number().int().nonnegative(),
    notes: memoryNotes,
  })
  .strict();
export type MemoryBackup = z.infer<typeof backupSchema>;
export type MemoryImportMode = "merge" | "restore";

/** Portable, intentionally plaintext notes only. No owner, project ID, usage,
 * permissions, prompts or other project data. The source revision is informational.
 */
export function exportMemoryBackup(memory: ProjectMemory): string {
  const backup = backupSchema.parse({
    format: "aperture.project-memory",
    version: 1,
    sourceRevision: memory.revision,
    notes: memory.notes,
  });
  return JSON.stringify(backup, null, 2);
}

export function parseMemoryBackup(text: string): MemoryBackup {
  if (
    text.length > MEMORY_BACKUP_MAX_BYTES ||
    new TextEncoder().encode(text).length > MEMORY_BACKUP_MAX_BYTES
  )
    throw new Error(BACKUP_TOO_LARGE);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error("Choose a valid Aperture memory backup JSON file.");
  }
  const backup = backupSchema.safeParse(raw);
  if (!backup.success)
    throw new Error(
      "Unsupported or invalid memory backup. Check its version, note limits and potential secrets.",
    );
  return backup.data;
}

export type MemoryImportRow = {
  action: "add" | "unchanged" | "duplicate" | "conflict" | "replace" | "remove";
  before?: MemoryNote;
  incoming?: MemoryNote;
  after?: MemoryNote;
};

function sameNote(a: MemoryNote, b: MemoryNote) {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    a.text === b.text &&
    a.enabled === b.enabled &&
    !!a.archived === !!b.archived &&
    a.origin === b.origin
  );
}

export type MemoryImportPlan = {
  baseRevision: number;
  mode: MemoryImportMode;
  next: MemoryNote[];
  rows: MemoryImportRow[];
  changed: boolean;
  error?: string;
};

/** Read-only review. Merge preserves existing notes and disables every new
 * note; an explicit restore instead matches the validated backup and order.
 * Neither mode trusts the backup revision for the destination's write.
 */
export function planMemoryImport(
  current: ProjectMemory,
  backup: MemoryBackup,
  mode: MemoryImportMode,
): MemoryImportPlan {
  const byId = new Map(current.notes.map((n) => [n.id, n]));
  const rows: MemoryImportRow[] = [];
  const next = mode === "merge" ? [...current.notes] : [...backup.notes];
  for (const incoming of backup.notes) {
    const before = byId.get(incoming.id);
    if (before) {
      if (sameNote(before, incoming))
        rows.push({ action: "unchanged", before, incoming, after: before });
      else if (mode === "merge") rows.push({ action: "conflict", before, incoming, after: before });
      else rows.push({ action: "replace", before, incoming, after: incoming });
      continue;
    }
    if (mode === "merge") {
      const assessment = assessMemory(incoming, next);
      if (assessment.status === "duplicate") {
        rows.push({
          action: "duplicate",
          before: next.find((n) => n.id === assessment.relatedIds[0]),
          incoming,
        });
        continue;
      }
      const after = { ...incoming, enabled: false };
      next.push(after);
      rows.push({ action: "add", incoming, after });
    } else {
      rows.push({ action: "add", incoming, after: incoming });
    }
  }
  if (mode === "restore") {
    const kept = new Set(backup.notes.map((n) => n.id));
    for (const before of current.notes) {
      if (!kept.has(before.id)) rows.push({ action: "remove", before });
    }
  }
  const changed =
    current.notes.length !== next.length ||
    next.some((note, i) => !current.notes[i] || !sameNote(note, current.notes[i]!));
  const valid = memoryNotes.safeParse(next);
  const error =
    next.length > MAX_NOTES
      ? `Combined notes exceed the ${MAX_NOTES}-note limit. Remove notes or choose a smaller backup.`
      : !valid.success
        ? "The resulting memory is invalid."
        : undefined;
  return { baseRevision: current.revision, mode, next, rows, changed, error };
}
