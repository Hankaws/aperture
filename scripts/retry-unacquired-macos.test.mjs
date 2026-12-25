import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { MACOS_JOB, NOT_ACQUIRED, decideRetry } from "./retry-unacquired-macos.mjs";

const CAPACITY =
  "Due to capacity constraints, jobs targeting macOS arm64 runners may experience longer queue times.";

const run = (over = {}) => ({
  id: 100,
  run_attempt: 1,
  head_branch: "feature",
  event: "pull_request",
  ...over,
});

/** As #690's macOS job was: cancelled with no runner and no steps. */
const unacquired = (over = {}) => ({
  id: 900,
  name: MACOS_JOB,
  status: "completed",
  conclusion: "cancelled",
  runner_name: "",
  steps: [],
  ...over,
});

const decide = (over = {}) =>
  decideRetry({
    run: run(),
    jobs: [unacquired()],
    annotations: [NOT_ACQUIRED, CAPACITY],
    laterRuns: [],
    ...over,
  });

test("a macOS job GitHub never gave a runner is run again", () => {
  assert.deepEqual(decide(), {
    retry: true,
    jobId: 900,
    reason: "no runner took the macOS job",
  });
  assert.equal(decide({ run: run({ run_attempt: 2 }) }).retry, true);
});

test("a macOS job that ran is left alone, passed or failed", () => {
  const steps = [{ name: "Test", conclusion: "success" }];
  assert.equal(
    decide({
      jobs: [unacquired({ conclusion: "success", runner_name: "GitHub Actions 1", steps })],
    }).retry,
    false,
  );
  assert.equal(
    decide({
      jobs: [unacquired({ conclusion: "failure", runner_name: "GitHub Actions 1", steps })],
    }).retry,
    false,
  );
  // Cancelled after it started, for example by the 40-minute limit.
  assert.equal(
    decide({ jobs: [unacquired({ runner_name: "GitHub Actions 1", steps })] }).retry,
    false,
  );
});

test("a queued job cancelled by a newer push is left alone", () => {
  assert.equal(
    decide({
      annotations: [
        "Canceling since a higher priority waiting request for ci-refs/pull/687/merge exists",
        CAPACITY,
      ],
    }).retry,
    false,
  );
  assert.equal(decide({ annotations: [] }).retry, false);
});

test("it stops after three attempts", () => {
  assert.equal(decide({ run: run({ run_attempt: 3 }) }).retry, false);
});

test("it does not compete with a newer CI run of the same branch", () => {
  assert.equal(
    decide({ laterRuns: [{ id: 101, head_branch: "feature", event: "pull_request" }] }).retry,
    false,
  );
  // Another branch's run, or this run itself, does not count.
  assert.equal(
    decide({ laterRuns: [{ id: 101, head_branch: "other", event: "pull_request" }] }).retry,
    true,
  );
  assert.equal(
    decide({ laterRuns: [{ id: 100, head_branch: "feature", event: "pull_request" }] }).retry,
    true,
  );
});

test("a run without a macOS job is left alone", () => {
  assert.equal(decide({ jobs: [{ id: 1, name: "typecheck · lint · test" }] }).retry, false);
});

test("it looks for the job and the workflow by the names they have", () => {
  const workflow = (file) =>
    readFileSync(new URL(`../.github/workflows/${file}`, import.meta.url), "utf8");
  const ci = workflow("ci.yml");
  const systems = [...ci.matchAll(/^ *- system: (.+?)\r?$/gm)].map((m) => m[1]);
  const names = [...ci.matchAll(/^ *name: (.+?)\r?$/gm)].flatMap((m) =>
    systems.map((system) => m[1].replace("${{ matrix.system }}", system)),
  );
  assert(names.includes(MACOS_JOB), `ci.yml has no job named "${MACOS_JOB}"`);
  const [, ciName] = /^name: (.+?)\r?$/m.exec(ci);
  assert.match(workflow("retry-unacquired-macos.yml"), new RegExp(`workflows: \\[${ciName}\\]`));
});
