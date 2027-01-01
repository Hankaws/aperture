/**
 * Publishes a merged release in one go, and says what it will do before it does it:
 *
 * 1. the GitHub release `vX.Y.Z` on the release's merge commit, with `docs/releases/X.Y.Z.md`;
 * 2. a new build of Aperture Agent Check and of Aperture Bot, each only when the release changed
 *    what it bundles, numbered after its newest release ("v1.26" → "v1.27");
 * 3. the tag `agent-check-vX.Y.Z` that publishes Agent Check's npm package, when it is new.
 *
 * Whatever is done already is skipped, so running it again finishes a half-done release. With
 * `--all`, releases skipped since the release before last go out first, without becoming the
 * latest; then the waiting ones, oldest first, each only as its GitHub release but the newest,
 * whose builds and npm tag cover the older ones' code.
 *
 *   npm run release:publish                  # the newest version on main; asks first
 *   npm run release:publish -- 0.49.1        # a given version; never takes "Latest" from a newer one
 *   npm run release:publish -- --all         # every eligible merged release not out yet, oldest first
 *   npm run release:publish -- --dry-run     # only say what it would do
 *   npm run release:publish -- --yes         # do not ask
 *
 * Needs the GitHub CLI signed in with the workflow scope (`gh auth login -s workflow`), as
 * starting a build is a workflow run. It ignores GITHUB_TOKEN, which is often a token made for
 * something else that cannot start workflows. Which files the actions bundle is read from the
 * release itself (a temporary worktree), so this checkout can be anywhere.
 */
import { assertCommunityRelease } from "./community-release.ts";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseChangelog, parseHeading } from "../src/lib/changelog.ts";
import {
  assertEligiblePlan,
  COMPARE_JQ,
  GH_MAX_BUFFER,
  GhRefused,
  ghRead,
  planText,
  publishAllPlan,
  publishPlan,
  staleFilesSince,
  selectReleaseVersions,
  type CompareSummary,
  type OlderRelease,
  type Plan,
  type PublishAction,
  type Step,
} from "../src/lib/release-publish.ts";
import { releaseCommit } from "../src/lib/release-url.ts";
import {
  assertEligibleRelease,
  readStrictMetadata,
  releaseMetadata,
  strictTagCommit,
  unexpectedWithdrawals,
  validReleaseVersion,
  withdrawnTagRefs,
  WITHDRAWN_RELEASES,
} from "../src/lib/release-withdrawal.ts";
import { newerPublished, releaseBuiltFrom } from "../src/lib/release-verify.ts";
import { ACTIONS, APERTURE, bundleInputs, root } from "./release-actions.ts";

class Stop extends Error {}

const git = (args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

/** gh without GITHUB_TOKEN, so the user's own sign-in (or GH_TOKEN) is what it uses. */
function gh(args: string[], options: { maxBuffer?: number } = {}): string {
  const env = { ...process.env };
  delete env.GITHUB_TOKEN;
  return execFileSync("gh", args, {
    cwd: root,
    env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
}

/** A GitHub API read; null when GitHub answers 404. */
function api<T>(path: string, jq?: string): T | null {
  try {
    return ghRead<T>(gh, path, jq);
  } catch (error) {
    if (error instanceof GhRefused) throw new Stop(error.message);
    throw error;
  }
}

const strictMetadata = (path: string) =>
  readStrictMetadata((p) => gh(["api", p], { maxBuffer: GH_MAX_BUFFER }), path);

/** Recheck before committing to the plan (including after an interactive prompt). */
async function publicationMetadata() {
  const releases = await releaseMetadata(strictMetadata, APERTURE);
  const refs = await withdrawnTagRefs(strictMetadata, APERTURE);
  const unexpected = unexpectedWithdrawals(
    releases.map((r) => r.tag_name),
    refs,
  );
  if (unexpected.length > 0)
    throw new Stop(
      `Unexpected withdrawn GitHub tag or release: ${unexpected.join(", ")}. Stop and investigate; no publication is allowed.`,
    );
  return releases;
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
  let status: string;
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
  const stale = from
    ? await staleFilesSince(
        api<CompareSummary>(`repos/${APERTURE}/compare/${from}...${target}`, COMPARE_JQ),
        () => bundleInputs(spec.entries, releaseCheckout(target)),
      )
    : { files: null, capped: false };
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
    staleFiles: stale.files,
    capped: stale.capped,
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
      ...(step.latest === false ? ["--latest=false"] : []),
    ]);
  else if (step.kind === "build")
    gh([
      "workflow",
      "run",
      "build.yml",
      "-R",
      step.repo,
      "-f",
      `aperture-ref=${step.target}`,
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

/** A merged release's commit on main, and its notes written out for `gh release create`. */
function releaseFiles(version: string): { target: string; notesFile: string } {
  assertEligibleRelease(version);
  const target = releaseCommit(git, version, "origin/main");
  if (!target)
    throw new Stop(`${version} is not on main yet. Merge its release pull request first.`);
  assertEligibleRelease(version, target);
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
  return { target, notesFile };
}

/** Asks (unless `yes`), then runs the steps in order, stopping at the first that fails. */
type CheckedRelease = { version: string; target: string; tagged: boolean; released: boolean };
async function carryOut(
  plan: Plan,
  yes: boolean,
  checked: readonly CheckedRelease[],
): Promise<number> {
  assertEligiblePlan(plan);
  for (const target of new Set(plan.steps.map((step) => step.target)))
    assertCommunityRelease(target);
  if (plan.steps.length === 0) return 0;
  if (!yes) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question("\nGo ahead? [y/N] ")).trim().toLowerCase();
    rl.close();
    if (answer !== "y" && answer !== "yes") {
      console.log("Nothing was published.");
      return 0;
    }
  }

  // Do not perform even the first mutation if any selected release tag moved
  // or a withdrawn release appeared after planning.
  const releases = await publicationMetadata();
  for (const release of checked) {
    const tagged = await checkReleaseTag(release.version, release.target);
    const matches = releases.filter((r) => r.tag_name === `v${release.version}`);
    if (
      tagged !== release.tagged ||
      matches.some((r) => r.draft) ||
      matches.some((r) => !r.draft) !== release.released
    )
      throw new Stop(
        `v${release.version} release or tag state changed since planning. Re-run the dry run.`,
      );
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

async function checkReleaseTag(version: string, target: string): Promise<boolean> {
  assertEligibleRelease(version, target);
  const existing = await strictTagCommit(strictMetadata, APERTURE, `v${version}`);
  if (existing !== null && existing !== target)
    throw new Stop(
      `v${version} is tagged on a different commit; do not publish or rebuild from it.`,
    );
  return existing !== null;
}

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const dryRun = args.includes("--dry-run");
  const yes = args.includes("--yes");
  const all = args.includes("--all");
  const positional = args.filter((a) => !a.startsWith("--"));
  if (
    positional.length > 1 ||
    args.some((a) => a.startsWith("--") && !["--all", "--yes", "--dry-run"].includes(a))
  )
    throw new Stop("Give one release version or --all, with --yes or --dry-run.");
  const asked = positional[0]?.replace(/^v/, "");
  if (asked !== undefined) {
    if (!validReleaseVersion(asked)) throw new Stop("Expected a release version X.Y.Z.");
    assertEligibleRelease(asked);
  }
  if (all && asked) throw new Stop("Give a version or --all, not both.");

  checkSignIn();
  git(["fetch", "-q", "origin", "main"]);
  const log = parseChangelog(git(["show", "origin/main:CHANGELOG.md"]));
  for (const entry of WITHDRAWN_RELEASES)
    if (releaseCommit(git, entry.version, "origin/main") !== entry.target)
      throw new Stop(
        `Could not verify the recorded withdrawn v${entry.version} target on origin/main.`,
      );
  const releases = await publicationMetadata();
  const published = releases.filter((r) => !r.draft).map((r) => r.tag_name);
  const merged = log.sections
    .map((s) => parseHeading(s.title).version)
    .filter((v): v is string => v !== null);
  const selection = selectReleaseVersions({ merged, published, asked, all });
  const skipped: OlderRelease[] = selection.skipped.map((version) => ({
    version,
    ...releaseFiles(version),
  }));
  const versions = selection.waiting;
  const checked: CheckedRelease[] = [];
  async function remember(release: OlderRelease): Promise<boolean> {
    const tagged = await checkReleaseTag(release.version, release.target);
    const matches = releases.filter((r) => r.tag_name === `v${release.version}`);
    if (matches.some((r) => r.draft) || (matches.length > 0 && !tagged))
      throw new Stop(
        `v${release.version} has a draft or unresolved release/tag; investigate before publishing.`,
      );
    const released = matches.some((r) => !r.draft);
    checked.push({ version: release.version, target: release.target, tagged, released });
    return released;
  }
  for (const release of skipped) await remember(release);
  if (all)
    for (const entry of WITHDRAWN_RELEASES)
      if (merged.includes(entry.version))
        console.log(
          `Aperture v${entry.version}: intentionally withdrawn; excluded from publication and backfill.`,
        );
  if (versions.length === 0) {
    if (skipped.length === 0) {
      console.log("Nothing is waiting: every eligible release on main is published.");
      return 0;
    }
    const plan = publishAllPlan({ skipped, older: [], newest: null });
    console.log(
      `Aperture ${skipped.map((r) => r.version).join(", ")}: merged, never published. Oldest first.\n\n${planText(plan)}`,
    );
    return dryRun ? 0 : await carryOut(plan, yes, checked);
  }
  const version = versions.at(-1)!;
  const older: OlderRelease[] = versions
    .slice(0, -1)
    .map((v) => ({ version: v, ...releaseFiles(v) }));
  const { target, notesFile } = releaseFiles(version);
  for (const release of older) await remember(release);
  const released = await remember({ version, target, notesFile });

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

  const newestPlan = publishPlan({
    version,
    target,
    released,
    newerOut: newerPublished(version, published),
    notesFile,
    actions,
    npm: {
      version: npmVersion,
      tagged: (await tagCommit(APERTURE, `agent-check-v${npmVersion}`)) !== null,
    },
  });
  const plan = publishAllPlan({ skipped, older, newest: { version, plan: newestPlan } });
  const earlier = [...skipped, ...older].map((r) => r.version);
  const heading =
    earlier.length > 0
      ? `Aperture ${[...earlier, version].join(", ")}: merged, not published yet. Oldest first.`
      : `Aperture ${version}, merged as ${target.slice(0, 9)}.`;
  console.log(`${heading}\n\n${planText(plan)}`);
  if (dryRun) return 0;
  return await carryOut(plan, yes, checked);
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
