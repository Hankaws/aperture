/**
 * Phase 8.4: summaries and limits for the local load and soak check, and the guard that keeps it
 * on this computer. docs/phase-8-load-soak.md says what the numbers mean and what they do not.
 *
 * Pure: nothing here opens a database, a socket or a file.
 */

// ---------------------------------------------------------------------------------------------
// Local-only guard

const LOOPBACK_NAMES = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/** Whether a host name is this computer only: localhost, ::1, or 127.0.0.0/8. */
export function isLoopbackHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (LOOPBACK_NAMES.has(host)) return true;
  const v4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  return v4 !== null && v4.slice(1).every((part) => Number(part) <= 255);
}

export type TargetCheck = { ok: true; origin: string } | { ok: false; reason: string };

/**
 * The local check runs in this process against a database in memory, so it needs no address at
 * all. When one is given anyway, it is accepted only when it is on this computer: http or https,
 * a loopback host, no user name or password. Anything else, a live site included, is refused.
 * The reason never repeats the address, which could hold a password.
 */
export function checkLocalTarget(raw: string | undefined | null): TargetCheck {
  if (raw === undefined || raw === null || raw.trim() === "")
    return { ok: true, origin: "in-process" };
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "The address could not be read." };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:")
    return { ok: false, reason: "Only an http or https address on this computer is accepted." };
  if (url.username || url.password)
    return { ok: false, reason: "An address with a user name or password is refused." };
  if (!isLoopbackHost(url.hostname))
    return {
      ok: false,
      reason:
        "The load and soak check runs only on this computer, against a database in memory. It refuses any address that is not loopback, and never touches a live site or database.",
    };
  return { ok: true, origin: url.origin };
}

/** Throws when `raw` is not an address on this computer. */
export function assertLocalTarget(raw: string | undefined | null): void {
  const checked = checkLocalTarget(raw);
  if (!checked.ok) throw new Error(checked.reason);
}

// ---------------------------------------------------------------------------------------------
// Summaries

export type LatencySummary = {
  count: number;
  minMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  meanMs: number;
};

const round = (value: number, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
};

/**
 * The value at `share` of the sorted list, by nearest rank: the smallest value that at least
 * that share of the samples are at or below. Null for an empty list.
 */
export function percentile(values: readonly number[], share: number): number | null {
  if (values.length === 0) return null;
  if (!(share >= 0 && share <= 1)) throw new RangeError("A share is from 0 to 1.");
  const sorted = [...values].sort((a, b) => a - b);
  if (share === 0) return sorted[0]!;
  const rank = Math.ceil(share * sorted.length);
  return sorted[Math.min(sorted.length, rank) - 1]!;
}

export function latencySummary(values: readonly number[]): LatencySummary | null {
  if (values.length === 0) return null;
  for (const value of values)
    if (!Number.isFinite(value) || value < 0) throw new RangeError("A latency is 0 or more ms.");
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((total, value) => total + value, 0);
  return {
    count: sorted.length,
    minMs: round(sorted[0]!),
    p50Ms: round(percentile(sorted, 0.5)!),
    p95Ms: round(percentile(sorted, 0.95)!),
    p99Ms: round(percentile(sorted, 0.99)!),
    maxMs: round(sorted[sorted.length - 1]!),
    meanMs: round(sum / sorted.length),
  };
}

export type WorkloadCounts = {
  /** Operations that did what they should, refusals the rules call for included. */
  ok: number;
  /** Operations that threw, answered wrongly, or broke an invariant. */
  failed: number;
  elapsedMs: number;
  latenciesMs: readonly number[];
};

export type WorkloadSummary = {
  name: string;
  operations: number;
  ok: number;
  failed: number;
  errorRate: number;
  elapsedMs: number;
  /** Operations per second, over the workload's own time. */
  throughputPerSecond: number;
  latency: LatencySummary | null;
};

export function summarizeWorkload(name: string, counts: WorkloadCounts): WorkloadSummary {
  const operations = counts.ok + counts.failed;
  return {
    name,
    operations,
    ok: counts.ok,
    failed: counts.failed,
    errorRate: operations === 0 ? 0 : round(counts.failed / operations, 5),
    elapsedMs: round(counts.elapsedMs),
    throughputPerSecond:
      counts.elapsedMs > 0 ? round((operations * 1000) / counts.elapsedMs, 1) : 0,
    latency: latencySummary(counts.latenciesMs),
  };
}

// ---------------------------------------------------------------------------------------------
// Memory across soak rounds

export type MemorySample = {
  round: number;
  rssBytes: number;
  heapUsedBytes: number;
  /** PGLite's WebAssembly memory and other memory outside the JavaScript heap. */
  externalBytes: number;
};

export type MemoryGrowth = {
  rounds: number;
  baseline: MemorySample | null;
  last: MemorySample | null;
  rssGrowthBytes: number;
  heapUsedGrowthBytes: number;
  externalGrowthBytes: number;
  /** Heap growth from one soak round to the next, after the first, on average. */
  heapUsedPerRoundBytes: number;
};

export function memoryGrowth(samples: readonly MemorySample[]): MemoryGrowth {
  const baseline = samples[0] ?? null;
  const last = samples[samples.length - 1] ?? null;
  const steps = Math.max(0, samples.length - 1);
  const heapUsedGrowthBytes = baseline && last ? last.heapUsedBytes - baseline.heapUsedBytes : 0;
  return {
    rounds: samples.length,
    baseline,
    last,
    rssGrowthBytes: baseline && last ? last.rssBytes - baseline.rssBytes : 0,
    heapUsedGrowthBytes,
    externalGrowthBytes: baseline && last ? last.externalBytes - baseline.externalBytes : 0,
    heapUsedPerRoundBytes: steps > 0 ? Math.round(heapUsedGrowthBytes / steps) : 0,
  };
}

// ---------------------------------------------------------------------------------------------
// Invariants the workloads check

export type InvariantResult = {
  id: string;
  workload: string;
  ok: boolean;
  detail: string;
};

// ---------------------------------------------------------------------------------------------
// Budgets

export type LoadSoakBudgets = {
  /** Share of operations that may fail. Staging fails a step over 1%. */
  maxErrorRate: number;
  /** Staging fails a step when one request in twenty takes over three seconds. */
  maxP95Ms: number;
  maxP99Ms: number;
  /** Heap growth from the first soak sample to the last. */
  maxHeapGrowthBytes: number;
  /** Resident memory growth from the first soak sample to the last. */
  maxRssGrowthBytes: number;
};

const MiB = 1024 * 1024;

/**
 * Proposed local budgets. The error and latency limits are the ones docs/staging.md uses for the
 * staging load steps. The memory limits are proposals for this disposable check. None is approved
 * by the owner, and none is a production capacity figure.
 */
export const PROPOSED_BUDGETS: LoadSoakBudgets = {
  maxErrorRate: 0.01,
  maxP95Ms: 3000,
  maxP99Ms: 5000,
  maxHeapGrowthBytes: 64 * MiB,
  maxRssGrowthBytes: 256 * MiB,
};

export type Finding = {
  id: string;
  level: "ok" | "over";
  summary: string;
};

export type LoadSoakVerdict = {
  passed: boolean;
  findings: Finding[];
};

export type JudgeInput = {
  workloads: readonly WorkloadSummary[];
  invariants: readonly InvariantResult[];
  memory: MemoryGrowth | null;
};

const mib = (bytes: number) => `${round(bytes / MiB, 1)} MiB`;
const percent = (share: number) => `${round(share * 100, 2)}%`;

/** Checks every workload, invariant and the memory growth against the budgets. */
export function judgeLoadSoak(
  input: JudgeInput,
  budgets: LoadSoakBudgets = PROPOSED_BUDGETS,
): LoadSoakVerdict {
  const findings: Finding[] = [];
  const add = (id: string, over: boolean, summary: string) =>
    findings.push({ id, level: over ? "over" : "ok", summary });

  for (const workload of input.workloads) {
    add(
      `${workload.name}:errors`,
      workload.operations === 0 || workload.errorRate > budgets.maxErrorRate,
      workload.operations === 0
        ? `${workload.name}: nothing ran.`
        : `${workload.name}: ${percent(workload.errorRate)} failed, budget ${percent(budgets.maxErrorRate)}.`,
    );
    if (workload.latency) {
      add(
        `${workload.name}:p95`,
        workload.latency.p95Ms > budgets.maxP95Ms,
        `${workload.name}: p95 ${workload.latency.p95Ms} ms, budget ${budgets.maxP95Ms} ms.`,
      );
      add(
        `${workload.name}:p99`,
        workload.latency.p99Ms > budgets.maxP99Ms,
        `${workload.name}: p99 ${workload.latency.p99Ms} ms, budget ${budgets.maxP99Ms} ms.`,
      );
    }
  }

  for (const invariant of input.invariants)
    add(`invariant:${invariant.id}`, !invariant.ok, `${invariant.workload}: ${invariant.detail}`);

  if (input.memory && input.memory.rounds >= 2) {
    const memory = input.memory;
    add(
      "memory:heap",
      memory.heapUsedGrowthBytes > budgets.maxHeapGrowthBytes,
      `Heap grew ${mib(memory.heapUsedGrowthBytes)} over ${memory.rounds - 1} soak rounds, budget ${mib(budgets.maxHeapGrowthBytes)}.`,
    );
    add(
      "memory:rss",
      memory.rssGrowthBytes > budgets.maxRssGrowthBytes,
      `Resident memory grew ${mib(memory.rssGrowthBytes)} over ${memory.rounds - 1} soak rounds, budget ${mib(budgets.maxRssGrowthBytes)}.`,
    );
  }

  return { passed: findings.every((finding) => finding.level === "ok"), findings };
}
