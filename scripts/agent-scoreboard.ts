/**
 * Writes the agent scoreboard (`src/lib/bot/scoreboard.ts`) from the git
 * history of well-known open-source projects: `npm run scoreboard`.
 *
 * Needs git and network, nothing else: each project is cloned once with
 * commits only (no files, no trees) into the cache folder, then fetched back
 * to a little before the window. The result is a dated snapshot the
 * `/scoreboard` page shows as it is.
 *
 * A week where nothing but the date would change leaves the file as it was,
 * and so does a run that could not read every project (it fails instead).
 * `--summary <file>` writes what changed, in Markdown, for the weekly pull
 * request (`.github/workflows/scoreboard.yml`).
 *
 * `--repos owner/a,owner/b` reads those instead of the usual list.
 *
 *   npm run scoreboard -- [--cache <dir>] [--days 90] [--out <file>] [--summary <file>] [--repos <list>]
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  boardChanged,
  boardSummary,
  parseGitLog,
  scoreboard,
  type GitCommit,
  type ScoreboardSnapshot,
} from "../src/lib/bot/scoreboard.ts";

/** Busy projects where agents' pull requests merge, from several ecosystems. */
export const REPOS = [
  "dotnet/runtime",
  "dotnet/aspire",
  "dotnet/aspnetcore",
  "dotnet/roslyn",
  "dotnet/sdk",
  "microsoft/vscode",
  "microsoft/vscode-python-environments",
  "microsoft/playwright",
  "microsoft/semantic-kernel",
  "Azure/azure-sdk-for-net",
  "vercel/ai",
  "PostHog/posthog",
  "getsentry/sentry",
  "supabase/supabase",
  "n8n-io/n8n",
  "langchain-ai/langchainjs",
  "modelcontextprotocol/typescript-sdk",
  "calcom/cal.com",
  "openai/codex",
];

const DAY = 86_400_000;

function flag(name: string): string | undefined {
  const at = process.argv.indexOf(`--${name}`);
  return at === -1 ? undefined : process.argv[at + 1];
}

function git(args: string[], cwd?: string): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 1 << 30,
    env: { ...process.env, GIT_LFS_SKIP_SMUDGE: "1", GIT_TERMINAL_PROMPT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 15 * 60_000,
  });
}

function history(repo: string, cache: string, since: string): GitCommit[] {
  const dir = join(cache, repo.replace("/", "__"));
  if (!existsSync(join(dir, ".git"))) {
    git([
      "clone",
      "-q",
      "--depth",
      "1",
      "--no-checkout",
      "--filter=tree:0",
      `https://github.com/${repo}`,
      dir,
    ]);
  }
  const branch = git(["rev-parse", "--abbrev-ref", "HEAD"], dir).trim();
  git(["fetch", "-q", "--filter=tree:0", `--shallow-since=${since}`, "origin", branch], dir);
  const log = git(
    [
      "log",
      "--first-parent",
      "FETCH_HEAD",
      `--since=${since}`,
      "--format=%H%x1f%aI%x1f%an%x1f%ae%x1f%s%x1f%b%x1e",
    ],
    dir,
  );
  return parseGitLog(log);
}

function main() {
  const cache = flag("cache") ?? join(homedir(), ".cache", "aperture-scoreboard");
  const days = Number(flag("days") ?? 90);
  const out = flag("out") ?? "src/lib/bot/scoreboard-data.json";
  const now = Date.now();
  // The window, the fixes that may follow its start, and a margin for reverts of what merged just before it.
  const since = new Date(now - (days + 30) * DAY).toISOString().slice(0, 10);
  mkdirSync(cache, { recursive: true });
  const histories: Array<{ repo: string; commits: GitCommit[] }> = [];
  const repos = flag("repos")?.split(",").filter(Boolean) ?? REPOS;
  for (const repo of repos) {
    try {
      const commits = history(repo, cache, since);
      histories.push({ repo, commits });
      console.log(`${repo}: ${commits.length} commits since ${since}`);
    } catch (error) {
      console.log(
        `${repo}: not read (${error instanceof Error ? error.message.split("\n")[0] : error})`,
      );
    }
  }
  // A project left out would look as if its agents had stopped: better no snapshot than that one.
  const missed = repos.filter((repo) => !histories.some((h) => h.repo === repo));
  if (missed.length > 0)
    throw new Error(
      `Not read: ${missed.join(", ")}. The snapshot is left as it was; run it again.`,
    );
  const board: ScoreboardSnapshot = {
    ...scoreboard(histories, now, days),
    read: histories.map((h) => h.repo),
  };
  let before: ScoreboardSnapshot | null = null;
  try {
    before = JSON.parse(readFileSync(out, "utf8")) as ScoreboardSnapshot;
  } catch {
    // No snapshot yet, or not one this script wrote: this is the first.
  }
  const summary = flag("summary");
  if (summary) writeFileSync(summary, `${boardSummary(before, board)}\n`);
  if (!boardChanged(before, board)) {
    console.log(
      `Nothing changed since ${before?.generatedAt.slice(0, 10)}: ${out} is left as it was.`,
    );
    return;
  }
  writeFileSync(out, `${JSON.stringify(board, null, 1)}\n`);
  for (const total of board.totals) {
    console.log(
      `${total.agent}: ${total.merged} merged, ${total.reverted.length} reverted, ${total.fixedAfter.length} fixed soon after`,
    );
  }
  console.log(
    `People: ${board.people.merged} merged, ${board.people.reverted} reverted. Wrote ${out}.`,
  );
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
