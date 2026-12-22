import { z } from "zod";
import { selectMemory } from "./memory-retrieval.ts";
import { CONTEXT_LIMIT, MAX_NOTES, memoryKinds, type ProjectMemory } from "./project-memory.ts";

const receiptSchema = z
  .object({
    projectId: z.string().regex(/^[a-zA-Z0-9_-]{1,68}$/),
    revision: z.number().int().nonnegative(),
    source: z.enum(["server", "local"]),
    entries: z
      .array(z.object({ id: z.string().uuid(), category: z.enum(memoryKinds) }).strict())
      .max(MAX_NOTES),
    characters: z.number().int().min(0).max(CONTEXT_LIMIT),
  })
  .strict()
  .refine(
    (r) =>
      new Set(r.entries.map((e) => e.id)).size === r.entries.length &&
      (r.entries.length === 0) === (r.characters === 0) &&
      (r.revision > 0 || r.entries.length === 0),
    "Inconsistent memory receipt.",
  );

export type MemoryContextReceipt = z.infer<typeof receiptSchema>;

/** One selection from one saved revision. Keep metadata separate from model input. */
export function prepareMemoryContext(
  memory: ProjectMemory,
  projectId: string,
  task: string,
  source: MemoryContextReceipt["source"],
  limit = CONTEXT_LIMIT,
): { context: string; receipt: MemoryContextReceipt } {
  const { context, noteIds } = selectMemory(memory.notes, task, limit);
  const notes = new Map(memory.notes.map((n) => [n.id, n]));
  return {
    context,
    receipt: {
      projectId,
      revision: memory.revision,
      source,
      entries: noteIds.map((id) => ({ id, category: notes.get(id)!.kind })),
      characters: context.length,
    },
  };
}

/** Drop malformed or extra fields; persisted receipts are strictly metadata. */
export function parseMemoryReceipt(value: unknown) {
  const parsed = receiptSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

/** Validate stream or persisted metadata without treating it as authorization. */
export function receiptForProject(value: unknown, projectId: string | null | undefined) {
  if (!projectId) return undefined;
  const parsed = parseMemoryReceipt(value);
  return parsed?.projectId === projectId ? parsed : undefined;
}

/** A receipt describes selection, not the model's attention or quality of output. */
export function receiptForCompletedContext(
  value: unknown,
  projectId: string | undefined,
  context: string | undefined,
  completedModelStep: boolean,
) {
  if (!completedModelStep) return undefined;
  const receipt = receiptForProject(value, projectId);
  return receipt?.characters === (context ?? "").length ? receipt : undefined;
}
