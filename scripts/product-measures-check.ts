/**
 * Phase 8.8: checks the product-measures design against its privacy rules, offline.
 * docs/phase-8-product-measures.md.
 *
 *   node --experimental-strip-types scripts/product-measures-check.ts [--json]
 *   node --experimental-strip-types scripts/product-measures-check.ts --record design.json [--json]
 *
 * DESIGN ONLY. NO COLLECTION IS ENABLED OR WIRED. COLLECTION WAITS FOR OWNER APPROVAL.
 *
 * Without --record it checks the proposed catalog with collection off. --record reads a JSON file:
 *   { "catalog": [...], "collectionEnabled": false, "ownerApproved": false, "events": [...] }
 * Any field left out takes its default: the proposed catalog, collection off, no approval.
 *
 * It reads only that file when given, writes nothing, stores nothing, and contacts nothing.
 *
 * Exit 0: the design passes every privacy rule. Exit 1: at least one violation.
 * Exit 2: the arguments or the record could not be read.
 */
import { readFileSync } from "node:fs";
import {
  evaluateMeasuresDesign,
  formatMeasuresDesign,
  type DesignInput,
} from "../src/lib/ops/product-measures.ts";

const USAGE = `Usage: node --experimental-strip-types scripts/product-measures-check.ts [--record <file>] [--json]`;

class UsageError extends Error {}

function parseArgs(argv: string[]): { record: string | null; json: boolean; help: boolean } {
  let record: string | null = null;
  let json = false;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--record") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--"))
        throw new UsageError("--record needs a file.");
      record = value;
      i += 1;
    } else throw new UsageError("Unknown argument.");
  }
  return { record, json, help };
}

function readRecord(path: string): DesignInput {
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
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed))
    throw new UsageError("The record is not an object.");
  const record = parsed as Record<string, unknown>;
  for (const key of Object.keys(record))
    if (!["catalog", "collectionEnabled", "ownerApproved", "events"].includes(key))
      throw new UsageError(`The record has an unknown field "${key}".`);
  return {
    catalog: record.catalog,
    collectionEnabled: record.collectionEnabled,
    ownerApproved: record.ownerApproved,
    events: record.events,
  };
}

function main(): number {
  let args: ReturnType<typeof parseArgs>;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : "Bad arguments."}\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    console.log(USAGE);
    return 0;
  }
  try {
    const input = args.record === null ? {} : readRecord(args.record);
    const report = evaluateMeasuresDesign(input);
    if (args.json) console.log(JSON.stringify(report, null, 2));
    else process.stdout.write(formatMeasuresDesign(report));
    return report.status === "passed" ? 0 : 1;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${USAGE}`);
      return 2;
    }
    console.error("The product measures check could not read its record.");
    return 2;
  }
}

process.exitCode = main();
