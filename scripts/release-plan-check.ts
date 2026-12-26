/**
 * Phase 8.6: prints the release-plan gate status. docs/phase-8-release-plan.md.
 *
 *   node --experimental-strip-types scripts/release-plan-check.ts [--json]
 *   node --experimental-strip-types scripts/release-plan-check.ts --record plan.json [--json]
 *
 * Without --record it uses the Phase 8 stack as it stands, with no gate recorded as done, so the
 * answer is blocked while the owner has not approved. --record reads a JSON file:
 *   { "gates": { "owner_approval": true, ... }, "prs": [ { "number": 700, "title": "...",
 *     "base": "main", "head": "...", "draft": true, "approved": false } ] }
 * A gate counts as done only when it is exactly true. Without "prs", the Phase 8 stack is used.
 *
 * It runs offline, reads only that file when given, writes nothing, and contacts nothing.
 *
 * Exit 0: ready. Exit 1: blocked. Exit 2: the arguments or the record could not be read.
 */
import { readFileSync } from "node:fs";
import {
  PHASE_8_STACK,
  evaluateReleasePlan,
  formatReleasePlan,
  type GateRecord,
  type PlannedPr,
} from "../src/lib/ops/release-plan.ts";

const USAGE = `Usage: node --experimental-strip-types scripts/release-plan-check.ts [--record <file>] [--json]`;

class UsageError extends Error {}

function parseArgs(argv: string[]): Map<string, string> {
  const flags = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--json" || arg === "--help" || arg === "-h")
      flags.set(arg === "-h" ? "--help" : arg, "1");
    else if (arg === "--record") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--"))
        throw new UsageError("--record needs a file.");
      flags.set(arg, value);
      i += 1;
    } else throw new UsageError("Unknown argument.");
  }
  return flags;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readPr(value: unknown, index: number): PlannedPr {
  if (!isObject(value)) throw new UsageError(`prs[${index}] is not an object.`);
  const { number, title, base, head, draft, approved } = value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 1)
    throw new UsageError(`prs[${index}].number is not a pull request number.`);
  if (typeof title !== "string" || typeof base !== "string" || typeof head !== "string")
    throw new UsageError(`prs[${index}] needs title, base and head as text.`);
  if (typeof draft !== "boolean") throw new UsageError(`prs[${index}].draft is not true or false.`);
  // Anything but exactly true is not an approval.
  return { number, title, base, head, draft, approved: approved === true };
}

function readRecord(path: string): { gates: GateRecord; prs: readonly PlannedPr[] } {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new UsageError(`The record ${path} could not be read.`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new UsageError(`The record ${path} is not JSON.`);
  }
  if (!isObject(parsed)) throw new UsageError("The record is not an object.");
  const gates = parsed.gates ?? {};
  if (!isObject(gates)) throw new UsageError("gates is not an object.");
  let prs: readonly PlannedPr[] = PHASE_8_STACK;
  if (parsed.prs !== undefined) {
    if (!Array.isArray(parsed.prs)) throw new UsageError("prs is not a list.");
    prs = parsed.prs.map(readPr);
  }
  return { gates: gates as GateRecord, prs };
}

function main(): number {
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
    const record = flags.has("--record")
      ? readRecord(flags.get("--record")!)
      : { gates: {}, prs: PHASE_8_STACK };
    const report = evaluateReleasePlan(record);
    if (flags.has("--json")) console.log(JSON.stringify(report, null, 2));
    else process.stdout.write(formatReleasePlan(report));
    return report.status === "ready" ? 0 : 1;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${USAGE}`);
      return 2;
    }
    console.error("The release plan check could not read its record.");
    return 2;
  }
}

process.exitCode = main();
