#!/usr/bin/env node
/**
 * Ask GitHub to run the macOS CI job again when GitHub never gave it a runner.
 *
 * Since late 2026 GitHub's hosted macOS arm64 runners have been short of
 * machines. A job that waits about 15 minutes without being picked up is
 * cancelled before its first step, with the annotation "The job was not
 * acquired by Runner of type hosted even after multiple attempts". Nothing in
 * the pull request ran, so the only remedy is to ask again, which is what a
 * person does with "Re-run failed jobs". This does that for them, at most
 * twice per workflow run, and only for that one annotation: a job that ran and
 * failed, or that a newer push cancelled, is left alone.
 *
 *   node scripts/retry-unacquired-macos.mjs <workflow-run-id>
 *
 * Needs GH_TOKEN with actions: write and checks: read, and GITHUB_REPOSITORY.
 */
import { execFileSync } from "node:child_process";
import { isMainModule } from "./with-app-env.mjs";

export const MACOS_JOB = "setup, tests and Agent Check (macOS)";
export const NOT_ACQUIRED =
  "The job was not acquired by Runner of type hosted even after multiple attempts";
/** The first try plus two more. A shortage that outlasts three tries needs a person. */
export const MAX_ATTEMPTS = 3;

/**
 * @param {object} input
 * @param {any} input.run the workflow run
 * @param {any[]} input.jobs the jobs of the run's latest attempt
 * @param {string[]} input.annotations messages on the macOS job's check run
 * @param {any[]} input.laterRuns CI runs of the same branch created after this run
 * @returns {{ retry: boolean, jobId?: number, reason: string }}
 */
export function decideRetry({ run, jobs, annotations, laterRuns }) {
  const job = jobs.find((j) => j.name === MACOS_JOB);
  if (!job) return { retry: false, reason: "the run has no macOS job" };
  if (job.conclusion !== "cancelled")
    return { retry: false, reason: `the macOS job is ${job.conclusion ?? job.status}` };
  if ((job.steps ?? []).length > 0 || job.runner_name)
    return { retry: false, reason: "the macOS job ran, so it was cancelled for another reason" };
  if (!annotations.some((m) => m.includes(NOT_ACQUIRED)))
    return {
      retry: false,
      reason: "the macOS job was cancelled, but not because no runner took it",
    };
  if ((run.run_attempt ?? 1) >= MAX_ATTEMPTS)
    return {
      retry: false,
      reason: `no runner took the macOS job in ${run.run_attempt} attempts; re-run it by hand later`,
    };
  const newer = laterRuns.find(
    (r) => r.id !== run.id && r.head_branch === run.head_branch && r.event === run.event,
  );
  if (newer)
    return { retry: false, reason: `a newer CI run (${newer.id}) is checking this branch` };
  return { retry: true, jobId: job.id, reason: "no runner took the macOS job" };
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function api(path) {
  return JSON.parse(gh(["api", path]));
}

if (isMainModule(import.meta.url)) {
  const [runId] = process.argv.slice(2);
  const repo = process.env.GITHUB_REPOSITORY;
  if (!runId || !repo) {
    console.error("usage: GITHUB_REPOSITORY=owner/repo retry-unacquired-macos.mjs <run-id>");
    process.exit(2);
  }
  const run = api(`repos/${repo}/actions/runs/${runId}`);
  const jobs = api(`repos/${repo}/actions/runs/${runId}/jobs?filter=latest&per_page=100`).jobs;
  const mac = jobs.find((j) => j.name === MACOS_JOB);
  const annotations =
    mac && mac.conclusion === "cancelled"
      ? api(`repos/${repo}/check-runs/${mac.id}/annotations`).map((a) => a.message ?? "")
      : [];
  const query = new URLSearchParams({
    branch: run.head_branch,
    created: `>${run.created_at}`,
    per_page: "50",
  });
  const laterRuns = api(`repos/${repo}/actions/workflows/ci.yml/runs?${query}`).workflow_runs;
  const decision = decideRetry({ run, jobs, annotations, laterRuns });
  console.log(`CI run ${runId} (attempt ${run.run_attempt}): ${decision.reason}.`);
  if (decision.retry) {
    gh(["api", "-X", "POST", `repos/${repo}/actions/jobs/${decision.jobId}/rerun`]);
    console.log(`Asked GitHub to run the macOS job ${decision.jobId} again.`);
  }
}
