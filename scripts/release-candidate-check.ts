/**
 * Phase 8.5: reviews a release candidate from the local repository and git history.
 * docs/phase-8-release-candidate.md.
 *
 *   node --experimental-strip-types scripts/release-candidate-check.ts
 *   node --experimental-strip-types scripts/release-candidate-check.ts --base v0.56.1 --head HEAD --json
 *   node --experimental-strip-types scripts/release-candidate-check.ts --draft-notes
 *
 * --base defaults to the newest tag named vX.Y.Z that HEAD can reach. --head defaults to HEAD.
 * It only reads: it writes no file, changes no version, makes no tag, and contacts no remote or
 * registry.
 *
 * Exit 0: no blocking findings. Exit 1: at least one blocking finding.
 * Exit 2: the arguments or a ref could not be read.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  auditReleaseCandidate,
  formatReport,
  type ChangedFile,
  type Commit,
  type LocalPackage,
} from "../src/lib/ops/release-candidate.ts";

const USAGE = `Usage: node --experimental-strip-types scripts/release-candidate-check.ts [--base <tag>] [--head <ref>] [--json] [--draft-notes]`;

const root = fileURLToPath(new URL("..", import.meta.url));

class UsageError extends Error {}

function git(args: string[]): string {
  return execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const REF = /^[A-Za-z0-9][A-Za-z0-9._/@+~^-]*$/;

function checkRef(ref: string, flag: string): string {
  if (!REF.test(ref) || ref.includes(".."))
    throw new UsageError(`${flag} is not a ref this check reads.`);
  return ref;
}

function resolve(ref: string, flag: string): string {
  try {
    return git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).trim();
  } catch {
    throw new UsageError(`${flag} ${ref} is not a commit in this repository.`);
  }
}

function latestReleaseTag(): string {
  const tags = git(["tag", "--merged", "HEAD", "--list", "v*", "--sort=-v:refname"])
    .split("\n")
    .map((t) => t.trim())
    .filter((t) => /^v\d+\.\d+\.\d+$/.test(t));
  if (!tags.length) throw new UsageError("No release tag named vX.Y.Z is reachable from HEAD.");
  return tags[0]!;
}

function showJson(sha: string, path: string): unknown {
  try {
    return JSON.parse(git(["show", `${sha}:${path}`]));
  } catch {
    return null;
  }
}

function showText(sha: string, path: string): string | null {
  try {
    return git(["show", `${sha}:${path}`]);
  } catch {
    return null;
  }
}

function parseArgs(args: string[]) {
  const flags = new Map<string, string>();
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]!;
    if (arg === "--json" || arg === "--draft-notes" || arg === "--help" || arg === "-h")
      flags.set(arg === "-h" ? "--help" : arg, "1");
    else if (arg === "--base" || arg === "--head") {
      const value = args[i + 1];
      if (value === undefined || value.startsWith("-"))
        throw new UsageError(`${arg} needs a value.`);
      flags.set(arg, checkRef(value, arg));
      i += 1;
    } else throw new UsageError("Unknown argument.");
  }
  return flags;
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
    const baseRef = flags.get("--base") ?? latestReleaseTag();
    const headRef = flags.get("--head") ?? "HEAD";
    const baseSha = resolve(baseRef, "--base");
    const headSha = resolve(headRef, "--head");

    const commits: Commit[] = git(["log", "--format=%H%x09%s", `${baseSha}..${headSha}`])
      .split("\n")
      .filter(Boolean)
      .map((line) => {
        const [sha, ...rest] = line.split("\t");
        return { sha: sha!, subject: rest.join("\t") };
      });

    const files: ChangedFile[] = [];
    const tokens = git(["diff", "--name-status", "-M", "-z", baseSha, headSha]).split("\0");
    for (let i = 0; i < tokens.length;) {
      const status = tokens[i++];
      if (!status) break;
      if (status.startsWith("R") || status.startsWith("C")) {
        i += 1; // the old path
        files.push({ status, path: tokens[i++] ?? "" });
      } else files.push({ status, path: tokens[i++] ?? "" });
    }

    const tree = git(["ls-tree", "-r", "--name-only", headSha]).split("\n").filter(Boolean);
    const treeSet = new Set(tree);
    const manifestPaths = tree.filter((p) => /^packages\/[^/]+(\/[^/]+)?\/package\.json$/.test(p));
    const dirs = new Set<string>(manifestPaths.map((p) => p.replace(/\/package\.json$/, "")));
    for (const p of tree) {
      const m = /^(packages\/[^/]+)\//.exec(p);
      if (m) dirs.add(m[1]!);
    }
    const packages: LocalPackage[] = [...dirs].sort().map((dir) => {
      const manifestPath = `${dir}/package.json`;
      return {
        dir,
        manifest: treeSet.has(manifestPath) ? showJson(headSha, manifestPath) : null,
        hasLicense: treeSet.has(`${dir}/LICENSE`),
        entries: [
          ...new Set(
            tree
              .filter((p) => p.startsWith(`${dir}/`))
              .map((p) => p.slice(dir.length + 1).split("/")[0]!),
          ),
        ],
      };
    });

    const workflowNodeVersions: string[] = [];
    for (const p of tree.filter((p) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(p))) {
      const text = showText(headSha, p) ?? "";
      for (const m of text.matchAll(/node-version:\s*["']?(\d+)/g))
        workflowNodeVersions.push(m[1]!);
    }

    // The working tree is what a candidate checkout builds, so read its manifests when head is HEAD.
    const useWorktree =
      headRef === "HEAD" &&
      git([
        "status",
        "--porcelain",
        "--",
        "package.json",
        "package-lock.json",
        "CHANGELOG.md",
      ]).trim() !== "";
    const readWork = (path: string) =>
      existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : null;
    const parse = (text: string | null) => {
      if (text === null) return null;
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    };
    const packageJson = useWorktree
      ? parse(readWork("package.json"))
      : showJson(headSha, "package.json");
    const lockfile = useWorktree
      ? parse(readWork("package-lock.json"))
      : showJson(headSha, "package-lock.json");
    const changelog =
      (useWorktree ? readWork("CHANGELOG.md") : showText(headSha, "CHANGELOG.md")) ?? "";

    const report = auditReleaseCandidate({
      base: { ref: baseRef, sha: baseSha },
      head: { ref: headRef, sha: headSha },
      commits,
      files,
      packageJson,
      lockfile,
      changelog,
      packages,
      workflowNodeVersions,
      rootHasLicense: treeSet.has("LICENSE"),
    });

    if (flags.has("--json")) {
      const shown = flags.has("--draft-notes")
        ? report
        : Object.fromEntries(Object.entries(report).filter(([key]) => key !== "draftNotes"));
      console.log(JSON.stringify(shown, null, 2));
    } else if (flags.has("--draft-notes")) {
      process.stdout.write(report.draftNotes);
    } else {
      process.stdout.write(formatReport(report));
    }
    return report.passed ? 0 : 1;
  } catch (error) {
    if (error instanceof UsageError) {
      console.error(`${error.message}\n${USAGE}`);
      return 2;
    }
    console.error("The release candidate check could not read the repository.");
    return 2;
  }
}

process.exitCode = main();
