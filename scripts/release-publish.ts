/**
 * Publishes a merged release in one go, and says what it will do before it does it:
 *
 * 1. the GitHub release `vX.Y.Z` on the release's merge commit, with `docs/releases/X.Y.Z.md`;
 * 2. a new build of Aperture Agent Check and of Aperture Bot, each only when the release changed
 *    what it bundles, numbered after its newest release ("v1.26" → "v1.27");
 * 3. the tag `agent-check-vX.Y.Z` that publishes Agent Check's npm package, when it is new.
 *
 * Whatever is done already is skipped, so running it again finishes a half-done release.
 *
 *   npm run release:publish                  # the newest version on main; asks first
 *   npm run release:publish -- 0.49.1        # a given version
 *   npm run release:publish -- --dry-run     # only say what it would do
 *   npm run release:publish -- --yes         # do not ask
 *
 * Needs the GitHub CLI signed in with the workflow scope (`gh auth login -s workflow`), as
 * starting a build is a workflow run. It ignores GITHUB_TOKEN, which is often a token made for
 * something else that cannot start workflows. Which files the actions bundle is read from the
 * release itself (a temporary worktree), so this checkout can be anywhere.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { latestVersion, parseChangelog } from "../src/lib/changelog.ts";
import {
  planText,
  publishPlan,
  type PublishAction,
  type Step,
} from "../src/lib/release-publish.ts";
import { releaseCommit } from "../src/lib/release-url.ts";
import { releaseBuiltFrom } from "../src/lib/release-verify.ts";
import { ACTIONS, APERTURE, bundleInputs, root } from "./release-actions.ts";

class Stop extends Error {}

const git = (args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** gh without GITHUB_TOKEN, so the user's own sign-in (or GH_TOKEN) is what it uses. */
function gh(args: string[]): string {
  const env = { ...process.env };
  delete env.GITHUB_TOKEN;
  return execFileSync("gh", args, {
    cwd: root,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    // A compare across several releases is over a megabyte, node's default.
    maxBuffer: 64 * 1024 * 1024,
  });
}

/** A GitHub API read; null when GitHub answers 404. */
function api<T>(path: string, jq?: string): T | null {
  try {
    return JSON.parse(gh(["api", path, ...(jq ? ["--jq", jq] : [])])) as T;
  } catch (error) {
    // gh's own message, or node's when gh did not get to say anything (stderr empty).
    const { stderr, message } = error as { stderr?: string; message?: string };
    const said = stderr?.trim() || message || String(error);
    if (/HTTP 404|Not Found/.test(said)) return null;
    throw new Stop(`GitHub refused ${path}: ${said.trim().split("\n")[0]}`);
  }
}

async function tagCommit(repo: string, tag: string): Promise<string | null> {
  const ref = api<{ object: { type: string; sha: string } }>(`repos/${repo}/git/ref/tags/${tag}`);
  if (!ref) return null;
  if (ref.object.type !== "tag") return ref.object.sha;
  return (
    api<{ object: { sha: string } }>(`repos/${repo}/git/tags/${ref.object.sha}`)?.object.sha ?? null
  );
}

function checkSignIn() {
  try {
    gh(["--version"]);
  } catch {
    throw new Stop(
      "The GitHub CLI is not installed: https://cli.github.com, then gh auth login -s workflow.",
    );
  }
  try {
    gh(["api", `repos/${APERTURE}`, "--jq", ".full_name"]);
  } catch {
    throw new Stop("The GitHub CLI cannot read the repository. Sign in: gh auth login -s workflow");
  }
  // A classic token lists its scopes; without `workflow` it cannot start the builds.
  let status = "";
  try {
    status = gh(["auth", "status"]);
  } catch (error) {
    status = String((error as { stdout?: string }).stdout ?? "");
  }
  const scopes = /Token scopes: (.*)/.exec(status)?.[1];
  if (scopes && !scopes.includes("workflow"))
    throw new Stop(
      "Your GitHub sign-in cannot start workflows. Add the scope: gh auth refresh -s workflow",
    );
}

/** The release's own files, checked out once on first use, for reading what a bundle is made of. */
let releaseTree: string | null = null;
function releaseCheckout(target: string): string {
  if (!releaseTree) {
    const dir = join(mkdtempSync(join(tmpdir(), "aperture-release-tree-")), "tree");
    git(["worktree", "add", "-q", "--detach", dir, target]);
    releaseTree = dir;
  }
  return `${releaseTree}/`;
}

async function actionState(spec: (typeof ACTIONS)[number], target: string): Promise<PublishAction> {
  const latest = api<{ tag_name: string; body?: string | null }>(
    `repos/${spec.repo}/releases/latest`,
  );
  const latestCommit = latest ? await tagCommit(spec.repo, latest.tag_name) : null;
  const message = latestCommit
    ? (api<{ commit: { message: string } }>(`repos/${spec.repo}/commits/${latestCommit}`)?.commit
        .message ?? null)
    : null;
  const from = releaseBuiltFrom({ message, notes: latest?.body ?? null });
  let staleFiles: string[] | null = null;
  if (from) {
    // Only the status and the file names: the patches are most of a large compare.
    const compare = api<{ status: string; files?: Array<{ filename: string }> }>(
      `repos/${APERTURE}/compare/${from}...${target}`,
      "{status, files: [.files[]? | {filename}]}",
    );
    if (compare?.status === "behind" || compare?.status === "identical") staleFiles = [];
    else if (compare) {
      const inputs = await bundleInputs(spec.entries, releaseCheckout(target));
      staleFiles = (compare.files ?? []).map((f) => f.filename).filter((f) => inputs.has(f));
    }
  }
  const running = ["queued", "in_progress"].some(
    (status) =>
      (api<{ total_count: number }>(
        `repos/${spec.repo}/actions/workflows/build.yml/runs?status=${status}&per_page=1`,
      )?.total_count ?? 0) > 0,
  );
  return {
    name: spec.name,
    repo: spec.repo,
    latestTag: latest?.tag_name ?? null,
    staleFiles,
    building: running,
  };
}

function run(step: Step) {
  if (step.kind === "release")
    gh([
      "release",
      "create",
      step.tag,
      "--repo",
      APERTURE,
      "--target",
      step.target,
      "--title",
      step.title,
      "--notes-file",
      step.notesFile,
    ]);
  else if (step.kind === "build")
    gh([
      "workflow",
      "run",
      "build.yml",
      "-R",
      step.repo,
      "-f",
      `aperture-ref=${step.ref}`,
      "-f",
      `release=${step.release}`,
    ]);
  // Made with the user's sign-in, the tag starts the npm workflow (one made by Actions' own token would not).
  else
    gh([
      "api",
      "-X",
      "POST",
      `repos/${APERTURE}/git/refs`,
      "-f",
      `ref=refs/tags/${step.tag}`,
      "-f",
      `sha=${step.target}`,
    ]);
}

function done(step: Step): string {
  if (step.kind === "release")
    return `Published https://github.com/${APERTURE}/releases/tag/${step.tag}`;
  if (step.kind === "build")
    return `Started ${step.name} ${step.release}: https://github.com/${step.repo}/actions/workflows/build.yml`;
  return `Tagged ${step.tag}: https://github.com/${APERTURE}/actions/workflows/publish-agent-check.yml`;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const yes = args.includes("--yes");
  const asked = args.find((a) => !a.startsWith("--"))?.replace(/^v/, "");

  checkSignIn();
  git(["fetch", "-q", "origin", "main"]);
  const version = asked ?? latestVersion(parseChangelog(git(["show", "origin/main:CHANGELOG.md"])));
  if (!version) throw new Stop("CHANGELOG.md on main names no version yet.");
  const target = releaseCommit(git, version, "origin/main");
  if (!target)
    throw new Stop(`${version} is not on main yet. Merge its release pull request first.`);

  let notes: string;
  try {
    notes = git(["show", `${target}:docs/releases/${version}.md`]);
  } catch {
    throw new Stop(
      `docs/releases/${version}.md is not in the release. Add it in a pull request first.`,
    );
  }
  const notesFile = join(mkdtempSync(join(tmpdir(), "aperture-release-")), `${version}.md`);
  writeFileSync(notesFile, notes);

  const actions: PublishAction[] = [];
  try {
    for (const spec of ACTIONS) actions.push(await actionState(spec, target));
  } finally {
    if (releaseTree) {
      git(["worktree", "remove", "--force", releaseTree]);
      rmSync(releaseTree, { recursive: true, force: true });
    }
  }
  const npmVersion = (
    JSON.parse(git(["show", `${target}:packages/agent-check/package.json`])) as { version: string }
  ).version;

  const plan = publishPlan({
    version,
    target,
    released: (await tagCommit(APERTURE, `v${version}`)) !== null,
    notesFile,
    actions,
    npm: {
      version: npmVersion,
      tagged: (await tagCommit(APERTURE, `agent-check-v${npmVersion}`)) !== null,
    },
  });
  console.log(`Aperture ${version}, merged as ${target.slice(0, 9)}.\n\n${planText(plan)}`);
  if (plan.steps.length === 0 || dryRun) return 0;

  if (!yes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question("\nGo ahead? [y/N] ")).trim().toLowerCase();
    rl.close();
    if (answer !== "y" && answer !== "yes") {
      console.log("Nothing was published.");
      return 0;
    }
  }

  console.log("");
  for (const step of plan.steps) {
    try {
      run(step);
    } catch (error) {
      const said = String((error as { stderr?: string }).stderr ?? error)
        .trim()
        .split("\n")[0];
      console.error(`Stopped: ${said}\nWhat is done stays done; run this again to finish.`);
      return 1;
    }
    console.log(done(step));
  }
  console.log(
    "\nThe builds take a few minutes each. The Release check workflow runs when the release is published; once the builds are done, npm run -s release:verify should pass.",
  );
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(
      error instanceof Stop
        ? error.message
        : `Could not publish: ${error instanceof Error ? error.message : String(error)}`,
    );
    process.exit(error instanceof Stop ? 1 : 2);
  },
);
