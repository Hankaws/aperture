/**
 * Phase 8.7: checks documentation against the repository, offline.
 * docs/phase-8-adoption-demo-positioning.md.
 *
 *   node --experimental-strip-types scripts/doc-claims-check.ts [--json]
 *   node --experimental-strip-types scripts/doc-claims-check.ts --doc README.md [--doc docs/x.md] [--json]
 *
 * Without --doc it checks the default list in src/lib/ops/doc-claims.ts. It reads the repository
 * only, writes nothing, and contacts nothing.
 *
 * Exit 0: no findings. Exit 1: at least one broken link, unknown command, missing script or
 * claim about the sale that does not hold. Exit 2: the arguments or a file could not be read.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, normalize, sep } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_DOCS,
  checkDocClaims,
  formatDocClaims,
  type DocFile,
} from "../src/lib/ops/doc-claims.ts";

const USAGE = `Usage: node --experimental-strip-types scripts/doc-claims-check.ts [--doc <file>]... [--json]`;

const root = fileURLToPath(new URL("..", import.meta.url));

class UsageError extends Error {}

function parseArgs(argv: string[]): { docs: string[]; json: boolean; help: boolean } {
  const docs: string[] = [];
  let json = false;
  let help = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === "--json") json = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg === "--doc") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--"))
        throw new UsageError("--doc needs a file.");
      docs.push(value);
      i += 1;
    } else throw new UsageError("Unknown argument.");
  }
  return { docs, json, help };
}

/** A path inside the repository, as "/" separated and relative to the root, or null. */
function insideRoot(given: string): string | null {
  const full = normalize(join(root, given));
  if (full !== root.replace(/[\\/]$/, "") && !full.startsWith(root)) return null;
  return full.slice(root.length).split(sep).join("/");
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
    const wanted = args.docs.length > 0 ? args.docs : DEFAULT_DOCS;
    const docs: DocFile[] = [];
    for (const given of wanted) {
      const path = insideRoot(given);
      if (
        path === null ||
        path === "" ||
        !existsSync(join(root, path)) ||
        !statSync(join(root, path)).isFile()
      ) {
        throw new UsageError(`The document ${given} is not a file in this repository.`);
      }
      docs.push({ path, text: readFileSync(join(root, path), "utf8") });
    }
    const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
      scripts?: Record<string, unknown>;
    };
    const report = checkDocClaims({
      docs,
      scripts: Object.keys(pkg.scripts ?? {}),
      exists: (repoPath) => existsSync(join(root, repoPath)),
    });
    if (args.json) console.log(JSON.stringify(report, null, 2));
    else process.stdout.write(formatDocClaims(report));
    return report.passed ? 0 : 1;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${USAGE}`);
      return 2;
    }
    console.error("The documentation claims check could not read the repository.");
    return 2;
  }
}

process.exitCode = main();
