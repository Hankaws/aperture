import { receiptForProject } from "../agent/memory-receipt.ts";
import type { JobRecord } from "./types.ts";

/** Server jobs never claim local-model or external-agent memory context. */
export function serverReceiptForProject(value: unknown, projectId: string | null) {
  const receipt = receiptForProject(value, projectId);
  return receipt?.source === "server" ? receipt : undefined;
}

/** A job's result and its receipt belong to the job's original project. */
export function jobMemoryReceipt(
  job: Pick<JobRecord, "status" | "kind" | "agentId" | "projectId" | "memoryReceipt">,
  projectId: string | null,
) {
  if (
    job.status !== "done" ||
    job.kind !== "composer" ||
    job.agentId !== null ||
    job.projectId !== projectId
  )
    return undefined;
  return serverReceiptForProject(job.memoryReceipt, projectId);
}
