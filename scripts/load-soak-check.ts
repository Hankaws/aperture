/**
 * Phase 8.4: local load and soak check on a disposable database in memory. docs/phase-8-load-soak.md.
 *
 *   node --experimental-strip-types scripts/load-soak-check.ts [--json]
 *     [--people <n>] [--rounds <n>] [--ops <n>] [--target <loopback address>]
 *
 * It takes no database address and reads no database setting. An optional --target is accepted
 * only when it is on this computer (loopback); any other address, a live site included, is
 * refused before anything runs. Nothing is contacted.
 *
 * Exit 0: every budget and invariant held. Exit 1: something went over. Exit 2: bad arguments or
 * a refused target.
 *
 * The exit code is set with process.exitCode and the process ends on its own, so nothing is cut
 * off mid-write and the disposable database is always closed first.
 */
import {
  memoryGrowth,
  runLoadSoakCheck,
  type LoadSoakReport,
} from "../src/lib/ops/load-soak-run.ts";
import { checkLocalTarget } from "../src/lib/ops/load-soak.ts";

const USAGE = `Usage: node --experimental-strip-types scripts/load-soak-check.ts [--json]
  [--people <1..500>] [--rounds <1..100>] [--ops <1..20000>] [--target <loopback address>]`;

class UsageError extends Error {}

function parseArgs(argv: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  const VALUES = new Set(["--people", "--rounds", "--ops", "--target"]);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--json") flags.set(arg, "1");
    else if (arg === "--help" || arg === "-h") flags.set("--help", "1");
    else if (VALUES.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--"))
        throw new UsageError(`${arg} needs a value.`);
      flags.set(arg, value);
      i += 1;
    } else throw new UsageError("Unknown argument.");
  }
  return flags;
}

function whole(flags: Map<string, string>, name: string, max: number): number | undefined {
  const raw = flags.get(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > max)
    throw new UsageError(`${name} is a whole number from 1 to ${max}.`);
  return value;
}

const mib = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;

function printReport(report: LoadSoakReport) {
  console.log("Local load and soak check on a disposable database in memory (PGLite).");
  console.log(report.note);
  console.log(
    `Settings: ${report.settings.burstPeople} at once in the burst, ${report.settings.soakRounds} soak rounds of ${report.settings.soakOpsPerRound} operations. Node ${report.node}.`,
  );
  const line = (w: LoadSoakReport["burst"][number]) => {
    const l = w.latency;
    return `  ${w.name}: ${w.operations} ops, ${w.failed} failed, ${w.throughputPerSecond}/s${
      l ? `; p50/p95/p99 ${l.p50Ms}/${l.p95Ms}/${l.p99Ms} ms, max ${l.maxMs} ms` : ""
    }`;
  };
  console.log("Burst:");
  for (const w of report.burst) console.log(line(w));
  console.log("Soak:");
  for (const w of report.soak.rounds) console.log(line(w));
  const growth = memoryGrowth(report.soak.memory);
  console.log(
    `Memory over ${Math.max(0, growth.rounds - 1)} soak rounds${report.soak.garbageCollected ? " (after garbage collection)" : " (no garbage collection exposed)"}: heap ${growth.heapUsedGrowthBytes >= 0 ? "+" : ""}${mib(growth.heapUsedGrowthBytes)}, resident ${growth.rssGrowthBytes >= 0 ? "+" : ""}${mib(growth.rssGrowthBytes)}, outside the heap ${growth.externalGrowthBytes >= 0 ? "+" : ""}${mib(growth.externalGrowthBytes)}.`,
  );
  for (const sample of report.soak.memory)
    console.log(
      `  round ${sample.round}: heap ${mib(sample.heapUsedBytes)}, resident ${mib(sample.rssBytes)}, outside ${mib(sample.externalBytes)}`,
    );
  console.log("Invariants:");
  for (const invariant of report.invariants)
    console.log(`  ${invariant.ok ? "ok  " : "FAIL"} ${invariant.detail}`);
  const limits = report.documentedLimits;
  console.log(
    `Documented limits: ${limits.dbConnectionsPerPool} connections per pool, ${limits.poolsPerServer} pools per server, under ${limits.plainPostgresConnections} on a plain PostgreSQL; Composer ${limits.rateLimitsPerMinute.composer} a minute, saves ${limits.rateLimitsPerMinute.save}; ${limits.backgroundJobSlots}.`,
  );
  for (const finding of report.verdict.findings)
    if (finding.level === "over") console.log(`  OVER ${finding.summary}`);
  console.log(
    `Took ${report.totalMs} ms. The budgets are proposals and are not approved by the owner.`,
  );
  console.log(report.passed ? "Passed." : "Failed.");
}

async function main(): Promise<number> {
  let flags: Map<string, string>;
  try {
    flags = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : "Bad arguments."}\n${USAGE}`);
    return 2;
  }

  if (flags.has("--help")) {
    console.log(USAGE);
    return 0;
  }

  try {
    const target = flags.get("--target");
    const checked = checkLocalTarget(target);
    if (!checked.ok) {
      console.error(checked.reason);
      return 2;
    }
    const report = await runLoadSoakCheck({
      target,
      burstPeople: whole(flags, "--people", 500),
      soakRounds: whole(flags, "--rounds", 100),
      soakOpsPerRound: whole(flags, "--ops", 20_000),
    });
    if (flags.has("--json")) console.log(JSON.stringify(report, null, 2));
    else printReport(report);
    return report.passed ? 0 : 1;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${USAGE}`);
      return 2;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  },
);
