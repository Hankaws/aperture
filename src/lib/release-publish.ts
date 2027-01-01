/**
 * What publishing a merged release still takes, in order: the GitHub release (its tag on the
 * release's merge commit), a new build of each action whose bundle the release changed, and the
 * npm tag that publishes Agent Check's package. Whatever is already done is left alone, so running
 * it twice does nothing the second time. Pure, for tests; `scripts/release-publish.ts` gathers
 * the facts from GitHub and runs the steps.
 */

import {
  assertEligibleRelease,
  assertEligibleTarget,
  withdrawnVersion,
  unexpectedWithdrawals,
} from "./release-withdrawal.ts";
import { newerPublished, skippedVersions, waitingVersions } from "./release-verify.ts";

/** The CLI selection policy is pure so withdrawal cannot be bypassed by a batch path. */
export function selectReleaseVersions(input: {
  merged: readonly string[];
  published: readonly string[];
  asked?: string;
  all: boolean;
}): { skipped: string[]; waiting: string[] } {
  if (unexpectedWithdrawals(input.published, []).length > 0)
    throw new Error("Unexpected withdrawn published release. Stop and investigate.");
  if (input.all && input.asked !== undefined) throw new Error("Give a version or --all, not both.");
  if (!input.all) {
    const version = input.asked ?? input.merged[0];
    if (!version) throw new Error("CHANGELOG.md on main names no version yet.");
    assertEligibleRelease(version);
    return { skipped: [], waiting: [version] };
  }
  const skipped = skippedVersions(input.merged, input.published);
  const waiting = waitingVersions(input.merged, input.published);
  if (
    skipped.length === 0 &&
    waiting.length === 0 &&
    input.merged.some((v) => withdrawnVersion(v) && !newerPublished(v, input.published))
  )
    throw new Error(
      "No eligible waiting releases. The recorded withdrawn release must not be backfilled; prepare a new reviewed version.",
    );
  return { skipped, waiting };
}

export type PublishAction = {
  name: string;
  repo: string;
  /** Its newest release ("v1.26"), or null before the first. */
  latestTag: string | null;
  /**
   * Files it bundles that changed between the Aperture commit its newest release was built from
   * and this release. Empty: it is built from code as new. Null: that commit is not known.
   */
  staleFiles: string[] | null;
  /**
   * GitHub's list of changed files stopped at its limit, so `staleFiles` comes from part of the
   * change: an empty list then does not show the action is up to date.
   */
  capped?: boolean;
  /** A build is queued or running already. */
  building: boolean;
};

export type PublishFacts = {
  version: string;
  /** The release's merge commit on main. */
  target: string;
  /** `vX.Y.Z` exists on GitHub already. */
  released: boolean;
  /**
   * A release newer than this one that is out already ("0.54.1"), or null. Then this one is
   * published without becoming the latest, which stays the newer one.
   */
  newerOut?: string | null;
  /** Where the release notes were written for `gh release create --notes-file`. */
  notesFile: string;
  actions: PublishAction[];
  /** Agent Check's npm package at the release, and whether its tag exists. */
  npm: { version: string; tagged: boolean };
};

export type Step =
  | {
      kind: "release";
      tag: string;
      target: string;
      title: string;
      notesFile: string;
      /** False for a release older than one already out: published without becoming the latest. */
      latest?: boolean;
      /** The newer release that stays the latest, when it is known. */
      newer?: string;
    }
  | {
      kind: "build";
      name: string;
      repo: string;
      release: string;
      ref: string;
      target: string;
      why: string;
    }
  | { kind: "npm"; tag: string; target: string };

export type Plan = { steps: Step[]; done: string[] };

/** The release after `tag`: "v1.26" → "v1.27", "v1.2.3" → "v1.3". The first is "v1.0". */
export function nextRelease(tag: string | null): string {
  const m = tag ? /^v(\d+)\.(\d+)/.exec(tag) : null;
  if (!m) return "v1.0";
  return `v${m[1]}.${Number(m[2]) + 1}`;
}

function listed(files: string[], max = 3): string {
  const shown = files.slice(0, max).join(", ");
  return files.length > max ? `${shown} and ${files.length - max} more` : shown;
}

export function publishPlan(facts: PublishFacts): Plan {
  assertEligibleRelease(facts.version, facts.target);
  const tag = `v${facts.version}`;
  const steps: Step[] = [];
  const done: string[] = [];

  if (facts.released) done.push(`Aperture ${facts.version}: released already (${tag}).`);
  else
    steps.push({
      kind: "release",
      tag,
      target: facts.target,
      title: `Aperture ${facts.version}`,
      notesFile: facts.notesFile,
      ...(facts.newerOut ? { latest: false, newer: facts.newerOut } : {}),
    });

  for (const action of facts.actions) {
    if (action.building) {
      done.push(`${action.name}: a build is running already; let it finish.`);
      continue;
    }
    if (action.staleFiles && action.staleFiles.length === 0 && !action.capped) {
      done.push(
        `${action.name}: ${action.latestTag ?? "its release"} already has this release's code.`,
      );
      continue;
    }
    const why =
      action.staleFiles === null
        ? `its newest release (${action.latestTag ?? "none"}) does not say what it was built from`
        : action.staleFiles.length === 0
          ? `GitHub lists only the first ${COMPARE_FILE_LIMIT} files changed since ${action.latestTag}, and none of those is one it bundles; whether one of the rest is cannot be told, so it is built to be safe`
          : `${action.staleFiles.length} ${action.staleFiles.length === 1 ? "file it bundles" : "files it bundles"} changed since ${action.latestTag}: ${listed(action.staleFiles)}`;
    steps.push({
      kind: "build",
      name: action.name,
      repo: action.repo,
      release: nextRelease(action.latestTag),
      ref: tag,
      target: facts.target,
      why,
    });
  }

  const npmTag = `agent-check-v${facts.npm.version}`;
  if (facts.npm.tagged) done.push(`npm: ${facts.npm.version} is tagged already (${npmTag}).`);
  else steps.push({ kind: "npm", tag: npmTag, target: facts.target });

  return { steps, done };
}

/** A release that `--all` publishes before the newest: its GitHub release and nothing else. */
export type OlderRelease = { version: string; target: string; notesFile: string };

/**
 * `release:publish --all`, oldest first:
 *
 * - `skipped`: merged releases older than one already out (release:verify's "never published"),
 *   published without becoming the latest;
 * - `older`: the waiting releases before the newest, each as its GitHub release;
 * - `newest`: the newest waiting release's whole plan, or null when only skipped ones are left.
 *
 * The builds and the npm tag come from the newest alone, which has every older release's code.
 */
export function publishAllPlan(input: {
  skipped: readonly OlderRelease[];
  older: readonly OlderRelease[];
  newest: { version: string; plan: Plan } | null;
}): Plan {
  const release = (r: OlderRelease, latest: boolean): Step => {
    assertEligibleRelease(r.version, r.target);
    return {
      kind: "release",
      tag: `v${r.version}`,
      target: r.target,
      title: `Aperture ${r.version}`,
      notesFile: r.notesFile,
      ...(latest ? {} : { latest: false }),
    };
  };
  if (input.newest) assertEligibleRelease(input.newest.version);
  const steps = [
    ...input.skipped.map((r) => release(r, false)),
    ...input.older.map((r) => release(r, true)),
    ...(input.newest?.plan.steps ?? []),
  ];
  const done = [...(input.newest?.plan.done ?? [])];
  const earlier = [...input.skipped, ...input.older].map((r) => r.version);
  if (input.newest && earlier.length > 0)
    done.push(
      `${earlier.join(", ")}: builds and npm come from ${input.newest.version}, which has their code.`,
    );
  else if (earlier.length > 0)
    done.push("Builds and npm: from the newest release, published already.");
  assertEligiblePlan({ steps, done });
  return { steps, done };
}

/** Validate every step before displaying or carrying out a plan. */
export function assertEligiblePlan(plan: Plan): void {
  for (const step of plan.steps) {
    if (step.kind === "release") assertEligibleRelease(step.tag.replace(/^v/, ""), step.target);
    else if (step.kind === "build") assertEligibleRelease(step.ref.replace(/^v/, ""), step.target);
    else assertEligibleTarget(step.target);
  }
}

/** The plan as it is shown before asking to go ahead. */
export function planText(plan: Plan): string {
  assertEligiblePlan(plan);
  const lines: string[] = [];
  if (plan.steps.length === 0) lines.push("Nothing left to publish.");
  else {
    lines.push("This will:");
    plan.steps.forEach((step, i) => {
      const n = `${i + 1}.`;
      if (step.kind === "release")
        lines.push(
          `${n} Publish the GitHub release ${step.title} (tag ${step.tag} on ${step.target.slice(0, 9)})${step.latest === false ? `, not as the latest${step.newer ? ` (${step.newer} is newer and stays the latest)` : ""}` : ""}.`,
        );
      else if (step.kind === "build")
        lines.push(
          `${n} Build ${step.name} ${step.release} from ${step.ref} (${step.target.slice(0, 9)}): ${step.why}.`,
        );
      else
        lines.push(
          `${n} Push the tag ${step.tag} on ${step.target.slice(0, 9)}, which publishes it to npm.`,
        );
    });
  }
  if (plan.done.length > 0) lines.push("", "Already done:", ...plan.done.map((d) => `- ${d}`));
  return lines.join("\n");
}

/**
 * Room for what `gh api` prints. Node's default is 1 MB, and a compare across a few releases
 * passes it (1.16 MB from v0.50.1's build to 0.50.2), which cuts gh off with nothing said.
 */
export const GH_MAX_BUFFER = 64 * 1024 * 1024;

/** Runs `gh` with these arguments and returns what it printed, as `execFileSync` does. */
export type GhRun = (args: string[], options: { maxBuffer: number }) => string;

export class GhRefused extends Error {}

/**
 * A GitHub API read through `gh api`, with `jq` to keep only what is used; null when GitHub
 * answers 404. A refusal says why: gh's own message, or node's when gh printed nothing (as when
 * the output outgrew the buffer).
 */
export function ghRead<T>(run: GhRun, path: string, jq?: string): T | null {
  try {
    return JSON.parse(
      run(["api", path, ...(jq ? ["--jq", jq] : [])], { maxBuffer: GH_MAX_BUFFER }),
    ) as T;
  } catch (error) {
    const { stderr, message } = (error ?? {}) as { stderr?: unknown; message?: string };
    const said = String(stderr ?? "").trim() || message || String(error);
    if (/HTTP 404|Not Found/.test(said)) return null;
    throw new GhRefused(`GitHub refused ${path}: ${said.trim().split("\n")[0]}`);
  }
}

/** GitHub lists at most this many files in a compare; past it, the list is part of the change. */
export const COMPARE_FILE_LIMIT = 300;

/** A compare's status and file names only: the patches are most of a large compare. */
export const COMPARE_JQ = "{status, files: [.files[]? | {filename}]}";

export type CompareSummary = { status: string; files?: Array<{ filename: string }> };

/**
 * The files an action bundles that changed since the commit it was built from: none when the
 * release is that commit or behind it, null when the compare is unknown. `capped` when GitHub's
 * list stopped at its limit, so files past it are not seen. `inputs` (what it bundles, read from
 * the release) is only worked out when something changed.
 */
export async function staleFilesSince(
  compare: CompareSummary | null,
  inputs: () => Promise<Set<string>>,
): Promise<{ files: string[] | null; capped: boolean }> {
  if (!compare) return { files: null, capped: false };
  if (compare.status === "behind" || compare.status === "identical")
    return { files: [], capped: false };
  const listed = (compare.files ?? []).map((file) => file.filename);
  const bundled = await inputs();
  return {
    files: listed.filter((file) => bundled.has(file)),
    capped: listed.length >= COMPARE_FILE_LIMIT,
  };
}
