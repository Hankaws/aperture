import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import test from "node:test";
import {
  PROPOSED_BUDGETS,
  assertLocalTarget,
  checkLocalTarget,
  isLoopbackHost,
  judgeLoadSoak,
  latencySummary,
  memoryGrowth,
  percentile,
  summarizeWorkload,
  type InvariantResult,
  type MemorySample,
  type WorkloadSummary,
} from "./load-soak.ts";
import { runLoadSoakCheck } from "./load-soak-run.ts";

const script = fileURLToPath(new URL("../../../scripts/load-soak-check.ts", import.meta.url));

function runScript(args: string[]) {
  return spawnSync(process.execPath, ["--experimental-strip-types", script, ...args], {
    encoding: "utf8",
    timeout: 120_000,
  });
}

// ---------------------------------------------------------------------------------------------
// The local-only guard

test("loopback hosts are this computer; anything else is not", () => {
  for (const host of ["localhost", "LOCALHOST", "127.0.0.1", "127.8.9.10", "[::1]", "::1"])
    assert.equal(isLoopbackHost(host), true, host);
  for (const host of [
    "aperturesais.grok.me",
    "example.com",
    "127.0.0.256",
    "127.0.0",
    "0.0.0.0",
    "10.0.0.1",
    "localhost.example.com",
    "127.0.0.1.nip.io",
  ])
    assert.equal(isLoopbackHost(host), false, host);
});

test("the guard accepts no address, or one on this computer, and refuses the rest", () => {
  assert.deepEqual(checkLocalTarget(undefined), { ok: true, origin: "in-process" });
  assert.deepEqual(checkLocalTarget(""), { ok: true, origin: "in-process" });
  assert.deepEqual(checkLocalTarget("http://localhost:5173/api/health"), {
    ok: true,
    origin: "http://localhost:5173",
  });
  assert.equal(checkLocalTarget("https://127.0.0.1").ok, true);
  assert.equal(checkLocalTarget("http://[::1]:8080").ok, true);
  for (const live of [
    "https://aperturesais.grok.me",
    "https://example.com",
    "http://192.168.10.1",
    "postgres://localhost/db",
    "not an address",
  ])
    assert.equal(checkLocalTarget(live).ok, false, live);
  assert.throws(() => assertLocalTarget("https://aperturesais.grok.me"), /only on this computer/);
  assert.doesNotThrow(() => assertLocalTarget("http://127.0.0.1:3000"));
});

test("a refused address is not repeated, since it could hold a password", () => {
  const checked = checkLocalTarget("http://someone:secret-password@example.com/");
  assert.equal(checked.ok, false);
  assert.doesNotMatch(JSON.stringify(checked), /secret-password|someone/);
  const live = checkLocalTarget("https://someone:secret-password@aperturesais.grok.me/");
  assert.equal(live.ok, false);
  assert.doesNotMatch(JSON.stringify(live), /secret-password/);
});

// ---------------------------------------------------------------------------------------------
// Summaries

test("percentiles are nearest rank", () => {
  const values = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.equal(percentile(values, 0.5), 50);
  assert.equal(percentile(values, 0.95), 95);
  assert.equal(percentile(values, 0.99), 99);
  assert.equal(percentile(values, 1), 100);
  assert.equal(percentile(values, 0), 1);
  assert.equal(percentile([7], 0.99), 7);
  assert.equal(percentile([], 0.5), null);
  assert.throws(() => percentile([1], 1.5), RangeError);
});

test("a latency summary has p50, p95, p99, min, max and mean", () => {
  const summary = latencySummary([5, 1, 3, 2, 4]);
  assert.deepEqual(summary, {
    count: 5,
    minMs: 1,
    p50Ms: 3,
    p95Ms: 5,
    p99Ms: 5,
    maxMs: 5,
    meanMs: 3,
  });
  assert.equal(latencySummary([]), null);
  assert.throws(() => latencySummary([-1]), RangeError);
  assert.throws(() => latencySummary([Number.NaN]), RangeError);
});

test("a workload summary gives the error rate and throughput", () => {
  const summary = summarizeWorkload("burst", {
    ok: 99,
    failed: 1,
    elapsedMs: 2000,
    latenciesMs: [1, 2, 3],
  });
  assert.equal(summary.operations, 100);
  assert.equal(summary.errorRate, 0.01);
  assert.equal(summary.throughputPerSecond, 50);
  assert.equal(summary.latency?.p50Ms, 2);
  const empty = summarizeWorkload("none", { ok: 0, failed: 0, elapsedMs: 0, latenciesMs: [] });
  assert.equal(empty.errorRate, 0);
  assert.equal(empty.throughputPerSecond, 0);
  assert.equal(empty.latency, null);
});

// ---------------------------------------------------------------------------------------------
// Memory

const sample = (round: number, heap: number, rss: number): MemorySample => ({
  round,
  heapUsedBytes: heap,
  rssBytes: rss,
  externalBytes: 0,
});

test("memory growth compares the last soak round with the baseline", () => {
  const MiB = 1024 * 1024;
  const growth = memoryGrowth([
    sample(0, 10 * MiB, 100 * MiB),
    sample(1, 11 * MiB, 101 * MiB),
    sample(2, 14 * MiB, 103 * MiB),
  ]);
  assert.equal(growth.rounds, 3);
  assert.equal(growth.heapUsedGrowthBytes, 4 * MiB);
  assert.equal(growth.rssGrowthBytes, 3 * MiB);
  assert.equal(growth.heapUsedPerRoundBytes, 2 * MiB);
  assert.equal(memoryGrowth([]).heapUsedGrowthBytes, 0);
  assert.equal(memoryGrowth([sample(0, 1, 1)]).heapUsedPerRoundBytes, 0);
});

// ---------------------------------------------------------------------------------------------
// Budgets

const workload = (name: string, over: Partial<WorkloadSummary> = {}): WorkloadSummary => ({
  name,
  operations: 100,
  ok: 100,
  failed: 0,
  errorRate: 0,
  elapsedMs: 100,
  throughputPerSecond: 1000,
  latency: { count: 100, minMs: 1, p50Ms: 2, p95Ms: 5, p99Ms: 8, maxMs: 9, meanMs: 3 },
  ...over,
});

test("the proposed budgets follow the staging load limits", () => {
  assert.equal(PROPOSED_BUDGETS.maxErrorRate, 0.01);
  assert.equal(PROPOSED_BUDGETS.maxP95Ms, 3000);
});

test("workloads inside every budget pass", () => {
  const verdict = judgeLoadSoak({
    workloads: [workload("a"), workload("b")],
    invariants: [{ id: "x", workload: "a", ok: true, detail: "held" }],
    memory: memoryGrowth([sample(0, 1000, 1000), sample(1, 2000, 2000)]),
  });
  assert.equal(verdict.passed, true);
  assert.ok(verdict.findings.every((finding) => finding.level === "ok"));
});

test("errors, slow p95 or p99, a broken invariant, memory growth and an empty run go over", () => {
  const MiB = 1024 * 1024;
  const over = (input: Parameters<typeof judgeLoadSoak>[0], id: string) => {
    const verdict = judgeLoadSoak(input);
    assert.equal(verdict.passed, false, id);
    assert.ok(
      verdict.findings.some((finding) => finding.id === id && finding.level === "over"),
      JSON.stringify(verdict.findings),
    );
  };
  const none: InvariantResult[] = [];
  over(
    { workloads: [workload("a", { errorRate: 0.02 })], invariants: none, memory: null },
    "a:errors",
  );
  over(
    { workloads: [workload("a", { operations: 0 })], invariants: none, memory: null },
    "a:errors",
  );
  over(
    {
      workloads: [
        workload("a", {
          latency: {
            count: 1,
            minMs: 1,
            p50Ms: 1,
            p95Ms: 3001,
            p99Ms: 3001,
            maxMs: 3001,
            meanMs: 1,
          },
        }),
      ],
      invariants: none,
      memory: null,
    },
    "a:p95",
  );
  over(
    {
      workloads: [
        workload("a", {
          latency: { count: 1, minMs: 1, p50Ms: 1, p95Ms: 10, p99Ms: 5001, maxMs: 5001, meanMs: 1 },
        }),
      ],
      invariants: none,
      memory: null,
    },
    "a:p99",
  );
  over(
    {
      workloads: [workload("a")],
      invariants: [
        { id: "slots", workload: "job-slots", ok: false, detail: "4 live with 3 slots" },
      ],
      memory: null,
    },
    "invariant:slots",
  );
  over(
    {
      workloads: [workload("a")],
      invariants: none,
      memory: memoryGrowth([sample(0, 0, 0), sample(1, 65 * MiB, 0)]),
    },
    "memory:heap",
  );
  over(
    {
      workloads: [workload("a")],
      invariants: none,
      memory: memoryGrowth([sample(0, 0, 0), sample(1, 0, 257 * MiB)]),
    },
    "memory:rss",
  );
});

// ---------------------------------------------------------------------------------------------
// The check itself, small and bounded

test("a small local load and soak check holds every invariant and budget", async () => {
  const from = performance.now();
  const report = await runLoadSoakCheck({ burstPeople: 8, soakRounds: 2, soakOpsPerRound: 60 });
  assert.ok(performance.now() - from < 60_000, "the bounded check stays quick");
  assert.equal(report.kind, "aperture-local-load-soak");
  assert.match(report.note, /Not a production capacity claim/);
  assert.deepEqual(
    report.burst.map((w) => w.name),
    ["rate-limit", "projects-and-chats", "job-slots", "health"],
  );
  assert.equal(report.soak.rounds.length, 2);
  assert.equal(report.soak.memory.length, 3);
  for (const w of [...report.burst, ...report.soak.rounds]) {
    assert.equal(w.failed, 0, w.name);
    assert.ok(w.operations > 0, w.name);
    assert.ok(
      w.latency && w.latency.p50Ms <= w.latency.p95Ms && w.latency.p95Ms <= w.latency.p99Ms,
    );
  }
  const ids = report.invariants.map((i) => i.id);
  assert.ok(ids.includes("rate-limit-never-over-limit"));
  assert.ok(ids.includes("rate-limit-keys-apart"));
  assert.ok(ids.some((id) => id.startsWith("job-slots-cap-1")));
  assert.ok(ids.some((id) => id.startsWith("job-slots-cap-3")));
  for (const invariant of report.invariants) assert.equal(invariant.ok, true, invariant.detail);
  assert.equal(report.documentedLimits.poolsPerServer, 2);
  assert.equal(report.documentedLimits.rateLimitsPerMinute.composer, 24);
  assert.equal(
    report.passed,
    true,
    JSON.stringify(report.verdict.findings.filter((f) => f.level === "over")),
  );
});

test("the check refuses a live target and bad sizes before it opens anything", async () => {
  await assert.rejects(
    runLoadSoakCheck({ target: "https://aperturesais.grok.me" }),
    /only on this computer/,
  );
  await assert.rejects(runLoadSoakCheck({ burstPeople: 0 }), RangeError);
  await assert.rejects(runLoadSoakCheck({ soakRounds: 101 }), RangeError);
  await assert.rejects(runLoadSoakCheck({ soakOpsPerRound: 1.5 }), RangeError);
});

test("the check makes no network calls, and fetch works again afterwards", async () => {
  const realFetch = globalThis.fetch;
  let called = 0;
  globalThis.fetch = (async () => {
    called++;
    return new Response("ok");
  }) as typeof fetch;
  try {
    const report = await runLoadSoakCheck({ burstPeople: 4, soakRounds: 1, soakOpsPerRound: 20 });
    assert.equal(report.burst.length, 4);
    assert.equal(called, 0);
    await fetch("http://127.0.0.1/");
    assert.equal(called, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

// ---------------------------------------------------------------------------------------------
// The script

test("the script refuses a live target and bad arguments with exit 2", () => {
  const live = runScript(["--target", "https://aperturesais.grok.me"]);
  assert.equal(live.status, 2);
  assert.match(live.stderr, /only on this computer/);
  assert.equal(runScript(["--people", "0"]).status, 2);
  assert.equal(runScript(["--rounds"]).status, 2);
  assert.equal(runScript(["--wat"]).status, 2);
});

test("the script runs a small check and prints JSON", () => {
  const result = runScript(["--json", "--people", "4", "--rounds", "1", "--ops", "20"]);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout) as { kind: string; passed: boolean; note: string };
  assert.equal(report.kind, "aperture-local-load-soak");
  assert.equal(report.passed, true);
  assert.match(report.note, /disposable PGLite/);
});
