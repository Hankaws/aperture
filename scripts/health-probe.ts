/**
 * Phase 8.3: judges one /api/health answer with src/lib/ops/health-alerts.ts and exits non-zero
 * when it pages, so a monitor or a cron check can act on it.
 * docs/phase-8-incident-support-runbooks.md.
 *
 *   node --experimental-strip-types scripts/health-probe.ts --fixture answer.json [--json]
 *   curl -s -w '\n%{http_code}' https://example/api/health | node --experimental-strip-types scripts/health-probe.ts --stdin --status 200
 *   node --experimental-strip-types scripts/health-probe.ts --url https://example/api/health
 *
 * The input is either a health report as /api/health answers it, or a probe record:
 *   { "status": 200, "body": { ... }, "responseMs": 120, "errorRate": 0.002, "availability": 0.999 }
 * Without --url nothing leaves this computer. --url asks that one address once, and sends nothing
 * else. The output holds only known fields and fixed words.
 *
 * Exit 0: ok, or warn (unless --fail-on warn). Exit 1: page (or warn with --fail-on warn).
 * Exit 2: the arguments or the input could not be read.
 */
import { readFileSync } from "node:fs";
import { isRecord } from "../src/lib/guards.ts";
import {
  evaluateHealth,
  failsAt,
  type AlertInput,
  type Maintenance,
  type Severity,
} from "../src/lib/ops/health-alerts.ts";

const USAGE = `Usage: node --experimental-strip-types scripts/health-probe.ts (--fixture <file> | --stdin | --url <address>)
  [--status <code>] [--json] [--fail-on page|warn] [--maintenance none|repair|restore]
  [--response-ms <ms>] [--error-rate <0..1>] [--availability <0..1>]
  [--expected-since <ISO time>] [--expected-version <version>] [--now <ISO time>]`;

class UsageError extends Error {}

const argv = process.argv.slice(2);
const VALUE_FLAGS = new Set([
  "--fixture",
  "--url",
  "--status",
  "--fail-on",
  "--maintenance",
  "--response-ms",
  "--error-rate",
  "--availability",
  "--expected-since",
  "--expected-version",
  "--now",
]);
const SWITCHES = new Set(["--stdin", "--json"]);

function parseArgs(args: string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (SWITCHES.has(arg)) out.set(arg, "1");
    else if (VALUE_FLAGS.has(arg)) {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("--"))
        throw new UsageError(`${arg} needs a value.`);
      out.set(arg, value);
      i += 1;
    } else throw new UsageError("Unknown argument.");
  }
  return out;
}

function numberFlag(flags: Map<string, string>, name: string, min: number, max: number) {
  const raw = flags.get(name);
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max)
    throw new UsageError(`${name} is not a number from ${min} to ${max}.`);
  return value;
}

type Probe = {
  status: number | null;
  body: unknown;
  responseMs?: number;
  errorRate?: number;
  availability?: number;
};

/** A probe record, or a bare health report. Text that is not JSON is kept as the body. */
function readProbe(text: string, statusFlag: number | undefined): Probe {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text.trim() === "" ? null : text;
  }
  if (isRecord(parsed) && ("status" in parsed || "body" in parsed) && !("ok" in parsed)) {
    const status = parsed.status;
    return {
      status: status === null ? null : typeof status === "number" ? status : (statusFlag ?? null),
      body: parsed.body ?? null,
      responseMs: typeof parsed.responseMs === "number" ? parsed.responseMs : undefined,
      errorRate: typeof parsed.errorRate === "number" ? parsed.errorRate : undefined,
      availability: typeof parsed.availability === "number" ? parsed.availability : undefined,
    };
  }
  const ok = isRecord(parsed) && parsed.ok === true;
  return { status: statusFlag ?? (parsed === null ? null : ok ? 200 : 503), body: parsed };
}

async function fromUrl(address: string): Promise<Probe> {
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    throw new UsageError("--url is not an address.");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new UsageError("--url must be http or https.");
  if (url.username || url.password)
    throw new UsageError("--url must not carry a name or a password.");
  const started = performance.now();
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(15_000),
      redirect: "manual",
      headers: { accept: "application/json" },
    });
    const text = await res.text();
    const responseMs = Math.round(performance.now() - started);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = text.trim() === "" ? null : text;
    }
    return { status: res.status, body, responseMs };
  } catch {
    return { status: null, body: null, responseMs: Math.round(performance.now() - started) };
  }
}

function readStdin(): string {
  try {
    return readFileSync(0, "utf8");
  } catch {
    throw new UsageError("Nothing could be read from stdin.");
  }
}

async function main(): Promise<number> {
  const flags = parseArgs(argv);
  const sources = ["--fixture", "--stdin", "--url"].filter((s) => flags.has(s));
  if (sources.length !== 1)
    throw new UsageError("Give exactly one of --fixture, --stdin or --url.");

  const failOn = flags.get("--fail-on") ?? "page";
  if (failOn !== "page" && failOn !== "warn") throw new UsageError("--fail-on is page or warn.");
  const maintenance = flags.get("--maintenance") ?? "none";
  if (maintenance !== "none" && maintenance !== "repair" && maintenance !== "restore")
    throw new UsageError("--maintenance is none, repair or restore.");
  const statusFlag = numberFlag(flags, "--status", 100, 599);
  const nowRaw = flags.get("--now");
  const now = nowRaw === undefined ? Date.now() : Date.parse(nowRaw);
  if (!Number.isFinite(now)) throw new UsageError("--now is not a time.");

  let probe: Probe;
  if (flags.has("--fixture")) {
    let text: string;
    try {
      text = readFileSync(flags.get("--fixture")!, "utf8");
    } catch {
      throw new UsageError("The fixture could not be read.");
    }
    probe = readProbe(text, statusFlag);
  } else if (flags.has("--stdin")) {
    probe = readProbe(readStdin(), statusFlag);
  } else {
    probe = await fromUrl(flags.get("--url")!);
  }

  const input: AlertInput = {
    status: probe.status,
    body: probe.body,
    responseMs: numberFlag(flags, "--response-ms", 0, Number.MAX_SAFE_INTEGER) ?? probe.responseMs,
    errorRate: numberFlag(flags, "--error-rate", 0, 1) ?? probe.errorRate,
    availability: numberFlag(flags, "--availability", 0, 1) ?? probe.availability,
    maintenance: maintenance as Maintenance,
    expectedSince: flags.get("--expected-since") ?? null,
    expectedVersion: flags.get("--expected-version") ?? null,
    now,
  };
  const report = evaluateHealth(input);

  if (flags.has("--json")) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`Severity: ${report.severity}`);
    for (const alert of report.alerts)
      console.log(`  ${alert.severity.padEnd(4)} ${alert.id}: ${alert.summary} (${alert.runbook})`);
  }
  return failsAt(report.severity as Severity, failOn) ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) => {
    console.error(error instanceof UsageError ? `${error.message}\n${USAGE}` : "The probe failed.");
    process.exitCode = 2;
  },
);
