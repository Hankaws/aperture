import type { RunFigures } from "../agent/figures.ts";
import type { MemoryContextReceipt } from "../agent/memory-receipt.ts";
import type { ApartEdit } from "@/lib/workspace/edits";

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
  edits: ApartEdit[] | null;
  memoryReceipt?: MemoryContextReceipt;
  /** What it has used so far, all its attempts together. */
  figures?: RunFigures;
  error: string | null;
  /** On a failed job: finished model steps that Retry goes on from. */
  savedSteps?: number;
  createdAt: string;
  finishedAt: string | null;
  /** A new one with every change, so that a list need not be sent again (`known.ts`). */
  mark?: string;
};

export type JobEventName =
  "queued" | "started" | "paused" | "resumed" | "retried" | "completed" | "failed" | "stopped";

export type JobEventRecord = {
  id: string;
  jobId: string;
  event: JobEventName;
  createdAt: string;
};
