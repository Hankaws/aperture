/**
 * What publishing a merged release still takes, in order: the GitHub release (its tag on the
 * release's merge commit), a new build of each action whose bundle the release changed, and the
 * npm tag that publishes Agent Check's package. Whatever is already done is left alone, so running
 * it twice does nothing the second time. Pure, for tests; `scripts/release-publish.ts` gathers
 * the facts from GitHub and runs the steps.
 */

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
  /** A build is queued or running already. */
  building: boolean;
};

export type PublishFacts = {
  version: string;
  /** The release's merge commit on main. */
  target: string;
  /** `vX.Y.Z` exists on GitHub already. */
  released: boolean;
  /** Where the release notes were written for `gh release create --notes-file`. */
  notesFile: string;
  actions: PublishAction[];
  /** Agent Check's npm package at the release, and whether its tag exists. */
  npm: { version: string; tagged: boolean };
};

export type Step =
  | { kind: "release"; tag: string; target: string; title: string; notesFile: string }
  | { kind: "build"; name: string; repo: string; release: string; ref: string; why: string }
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
    });

  for (const action of facts.actions) {
    if (action.building) {
      done.push(`${action.name}: a build is running already; let it finish.`);
      continue;
    }
    if (action.staleFiles && action.staleFiles.length === 0) {
      done.push(
        `${action.name}: ${action.latestTag ?? "its release"} already has this release's code.`,
      );
      continue;
    }
    const why =
      action.staleFiles === null
        ? `its newest release (${action.latestTag ?? "none"}) does not say what it was built from`
        : `${action.staleFiles.length} ${action.staleFiles.length === 1 ? "file it bundles" : "files it bundles"} changed since ${action.latestTag}: ${listed(action.staleFiles)}`;
    steps.push({
      kind: "build",
      name: action.name,
      repo: action.repo,
      release: nextRelease(action.latestTag),
      ref: tag,
      why,
    });
  }

  const npmTag = `agent-check-v${facts.npm.version}`;
  if (facts.npm.tagged) done.push(`npm: ${facts.npm.version} is tagged already (${npmTag}).`);
  else steps.push({ kind: "npm", tag: npmTag, target: facts.target });

  return { steps, done };
}

/** The plan as it is shown before asking to go ahead. */
export function planText(plan: Plan): string {
  const lines: string[] = [];
  if (plan.steps.length === 0) lines.push("Nothing left to publish.");
  else {
    lines.push("This will:");
    plan.steps.forEach((step, i) => {
      const n = `${i + 1}.`;
      if (step.kind === "release")
        lines.push(
          `${n} Publish the GitHub release ${step.title} (tag ${step.tag} on ${step.target.slice(0, 9)}).`,
        );
      else if (step.kind === "build")
        lines.push(`${n} Build ${step.name} ${step.release} from ${step.ref}: ${step.why}.`);
      else
        lines.push(
          `${n} Push the tag ${step.tag} on ${step.target.slice(0, 9)}, which publishes it to npm.`,
        );
    });
  }
  if (plan.done.length > 0) lines.push("", "Already done:", ...plan.done.map((d) => `- ${d}`));
  return lines.join("\n");
}
