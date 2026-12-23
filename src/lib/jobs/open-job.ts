import { useWorkspace } from "@/lib/workspace/store";
import { restoreRedacted } from "@/lib/agent/unredact";
import { jobMemoryReceipt } from "./memory-receipt";
import type { JobRecord } from "./types";

/** A finished background job's reply and staged edits, added to Composer as their own run. */
export function openJobInComposer(job: JobRecord): boolean {
  const ws = useWorkspace.getState();
  if (job.status !== "done" || job.projectId !== ws.projectId) return false;
  if (jobOpened(job, ws.messages)) return true;
  const memoryReceipt = jobMemoryReceipt(job, ws.projectId);
  // The job's files were the workspace's when it started; the edits come back on their redacted copy.
  const edits = restoreRedacted(
    (job.edits ?? []).map((edit, i) => ({
      ...edit,
      id: `${job.id}_${i}_${edit.path}`,
      status: "pending" as const,
    })),
    ws.files,
  );
  ws.addMessage({
    id: `a_${job.id}`,
    runId: `a_${job.id}`,
    role: "assistant",
    content: job.text?.trim() || "Background job finished.",
    edits,
    agentLabel: job.agentName ?? "Aperture",
    createdAt: Date.now(),
    ...(memoryReceipt ? { memoryReceipt } : {}),
    ...(job.figures ? { figures: job.figures } : {}),
  });
  return true;
}

/** What a job used, once it is over: until then a part of it is always missing. */
export function endedFigures(job: JobRecord) {
  return ["done", "failed", "stopped"].includes(job.status) ? job.figures : undefined;
}

/** Whether this job's reply is already in Composer. */
export function jobOpened(job: JobRecord, messages: Array<{ id: string }>): boolean {
  return messages.some((message) => message.id === `a_${job.id}`);
}
