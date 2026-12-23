import type { RunFigures } from "../agent/figures.ts";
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
  /** What it has used so far, all its attempts together. */
  figures?: RunFigures;
  error: string | null;
  /** On a failed job: finished model steps that Retry goes on from. */
  savedSteps?: number;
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
