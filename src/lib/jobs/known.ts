import type { JobRecord } from "./types";

/**
 * The editor asks for a project's jobs every other second while one runs. The reply and edits of a
 * finished one can be megabytes, so the browser names the jobs it has by their `mark`, and only
 * what has changed is sent again.
 */
export type KnownJob = { id: string; mark: string };

/** In the answer: this job is still as the browser has it. */
export type SameJob = { id: string; same: true };

export function knownJobs(jobs: JobRecord[]): KnownJob[] {
  return jobs.flatMap(({ id, mark }) => (mark ? [{ id, mark }] : []));
}

/** The whole list again, from an answer to these `jobs`. */
export function withKnown(answer: (JobRecord | SameJob)[], jobs: JobRecord[]): JobRecord[] {
  const had = new Map(jobs.map((job) => [job.id, job]));
  return answer.flatMap((job) => ("same" in job ? (had.get(job.id) ?? []) : job));
}
