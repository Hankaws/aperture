import type { MemoryContextReceipt } from "../agent/memory-receipt.ts";
import type { ProposedEdit } from "@/lib/workspace/types";

export type JobStatus = "queued" | "running" | "paused" | "done" | "failed" | "stopped";
export type JobKind = "composer" | "acp";

export type JobRecord = {
  id: string;
  projectId: string | null;
  kind: JobKind;
  agentId: string | null;
  agentName: string | null;
  instruction: string;
  status: JobStatus;
  text: string | null;
  edits: ProposedEdit[] | null;
  memoryReceipt?: MemoryContextReceipt;
  error: string | null;
  createdAt: string;
  finishedAt: string | null;
};

export type JobEventName =
  "queued" | "started" | "paused" | "resumed" | "retried" | "completed" | "failed" | "stopped";

export type JobEventRecord = {
  id: string;
  jobId: string;
  event: JobEventName;
  createdAt: string;
};
