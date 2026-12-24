import { toast } from "sonner";
import { bringIn } from "@/lib/workspace/bring-in";
import { useWorkspace } from "@/lib/workspace/store";
import { restoreRedacted } from "@/lib/agent/unredact";
import { jobMemoryReceipt } from "./memory-receipt";
import type { JobRecord } from "./types";

/** A finished background job's reply and staged edits, added to Composer as their own run. False when they cannot be. */
export function openJobInComposer(job: JobRecord): boolean {
  const ws = useWorkspace.getState();
  if (job.status !== "done" || job.projectId !== ws.projectId) {
    toast.error("Open this finished job's project first.");
    return false;
  }
  if (jobOpened(job, ws.messages)) {
    toast.success("Already open in Composer");
    return true;
  }
  const memoryReceipt = jobMemoryReceipt(job, ws.projectId);
  // A job that 0.54.8 or before finished has its edits on the redacted copy of its files.
  const edits = restoreRedacted(
    (job.edits ?? []).map((edit, i) => ({
      ...edit,
      id: `${job.id}_${i}_${edit.path}`,
      status: "pending" as const,
    })),
    ws.files,
  );
  return bringIn(
    {
      id: `a_${job.id}`,
      content: job.text?.trim() || "Background job finished.",
      edits,
      agentLabel: job.agentName ?? "Aperture",
      createdAt: Date.now(),
      ...(memoryReceipt ? { memoryReceipt } : {}),
      ...(job.figures ? { figures: job.figures } : {}),
    },
    job.instruction,
    "Opened in Composer",
  );
}

/** What a job used, once it is over: until then a part of it is always missing. */
export function endedFigures(job: JobRecord) {
  return ["done", "failed", "stopped"].includes(job.status) ? job.figures : undefined;
}

/** Whether this job's reply is already in Composer. */
export function jobOpened(job: JobRecord, messages: Array<{ id: string }>): boolean {
  return messages.some((message) => message.id === `a_${job.id}`);
}
