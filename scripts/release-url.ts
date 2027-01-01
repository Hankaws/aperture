/**
 * Prints the link that publishes a release on GitHub in one click: the "new
 * release" form with its tag, commit, title and notes (docs/releases/X.Y.Z.md)
 * filled in. Open it, read it over, and choose Publish release.
 *
 *   npm run -s release-url            # the newest version on main
 *   npm run -s release-url -- 0.15.0
 */
import { assertCommunityRelease } from "./community-release.ts";
import { execFileSync } from "node:child_process";
import { latestVersion, parseChangelog } from "../src/lib/changelog.ts";
import { newReleaseUrl, RELEASE_REPO, releaseCommit } from "../src/lib/release-url.ts";
import {
  assertEligibleRelease,
  withdrawnTagNames,
  WITHDRAWN_RELEASES,
} from "../src/lib/release-withdrawal.ts";

const root = new URL("..", import.meta.url);
const git = (args: string[]) =>
  execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** The link, or why there is none; the exit code says which. */
function main(): number {
  if (process.argv.length > 3) throw new Error("Give a single version X.Y.Z.");
  const asked = process.argv[2]?.replace(/^v/, "");
  if (asked !== undefined) assertEligibleRelease(asked);

  // Do not generate a publishable link from a stale or unverifiable checkout.
  git(["fetch", "-q", "origin", "main"]);
  const ref = "origin/main";
  const log = parseChangelog(git(["show", `${ref}:CHANGELOG.md`]));
  const version = asked ?? latestVersion(log);
  if (!version) throw new Error("CHANGELOG.md names no version yet.");
  assertEligibleRelease(version);
  for (const entry of WITHDRAWN_RELEASES)
    if (releaseCommit(git, entry.version, ref) !== entry.target)
      throw new Error(
        `Could not verify the recorded withdrawn v${entry.version} target on origin/main.`,
      );

  const withdrawn = git([
    "ls-remote",
    "--tags",
    "origin",
    ...withdrawnTagNames.map((tag) => `refs/tags/${tag}`),
  ]).trim();
  if (withdrawn)
    throw new Error("Unexpected withdrawn GitHub tag. Stop publication and investigate.");

  const target = releaseCommit(git, version, ref);
  if (!target)
    throw new Error(`${version} is not on main yet. Merge its release pull request first.`);
  assertEligibleRelease(version, target);
  assertCommunityRelease(target);

  const tag = `refs/tags/v${version}`;
  const tagged = git(["ls-remote", "--tags", "origin", tag, `${tag}^{}`]).trim();
  if (tagged) {
    const refs = new Map(
      tagged.split("\n").map((line) => {
        const match = /^([0-9a-f]{40})\t(.+)$/.exec(line);
        if (!match || (match[2] !== tag && match[2] !== `${tag}^{}`))
          throw new Error("Could not verify the existing release tag.");
        return [match[2]!, match[1]!] as const;
      }),
    );
    if (
      refs.size !== tagged.split("\n").length ||
      !refs.has(tag) ||
      (refs.get(`${tag}^{}`) ?? refs.get(tag)) !== target
    )
      throw new Error(
        `v${version} is tagged on a different commit; do not publish or rebuild from it.`,
      );
    console.log(
      `v${version} is already tagged. Its release: https://github.com/${RELEASE_REPO}/releases/tag/v${version}`,
    );
    return 0;
  }

  const notes = git(["show", `${target}:docs/releases/${version}.md`]);
  const { url, withNotes } = newReleaseUrl({ version, target, notes });
  console.log(url);
  if (!withNotes)
    console.error(
      `The notes are too long for a link: paste docs/releases/${version}.md from ${target} into the form.`,
    );
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
