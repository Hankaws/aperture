import { z } from "zod";
import { selectMemory, type MemoryTask } from "./memory-retrieval.ts";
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
  task: MemoryTask,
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

const backgroundReceiptsSchema = z
  .array(z.object({ turn: z.enum(["initial", "fix"]), receipt: receiptSchema }).strict())
  .min(1)
  .max(2)
  .refine(
    (rows) =>
      rows.every((row) => row.receipt.projectId === rows[0]?.receipt.projectId) &&
      (rows.length === 1 || (rows[0]?.turn === "initial" && rows[1]?.turn === "fix")),
    "Background receipts must identify distinct, ordered turns of the same project.",
  );

export type BackgroundMemoryReceipt = z.infer<typeof backgroundReceiptsSchema>[number];

/** One browser background run can contain two model turns (one automatic fix).
 * Never conflate their memory snapshots, or assume a missing receipt was empty.
 */
export function parseBackgroundMemoryReceipts(value: unknown) {
  const parsed = backgroundReceiptsSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

export function backgroundReceiptsForProject(value: unknown, projectId: string | null | undefined) {
  if (!projectId) return undefined;
  const parsed = parseBackgroundMemoryReceipts(value);
  return parsed?.every((row) => row.receipt.projectId === projectId) ? parsed : undefined;
}
