/**
 * Phase 8.6: a release-plan gate check that reads only what it is given.
 *
 * It evaluates the readiness checklist for the Phase 8 release (owner approval, CI, backup,
 * staging, live dependency advisories, rollback target, version, release notes) and checks the
 * order in which the stacked pull requests would be merged. It reports "ready" or "blocked", with
 * every missing gate and what to do next.
 *
 * It fails closed: a gate that is not recorded as done counts as missing, and without the owner's
 * explicit approval the plan is always blocked. Everything here is pure. Nothing here merges,
 * deploys, rolls back, changes a version, makes a tag, or publishes anything.
 * docs/phase-8-release-plan.md.
 */

export type GateId =
  | "owner_approval"
  | "ci_green"
  | "backup_verified"
  | "staging_verified"
  | "live_advisory_check"
  | "rollback_target_recorded"
  | "version_chosen"
  | "release_notes_reviewed";

export type Gate = {
  id: GateId;
  label: string;
  /** What "done" means. */
  done: string;
  /** What to do while it is missing. */
  next: string;
};

export const GATES: readonly Gate[] = [
  {
    id: "owner_approval",
    label: "Owner approval",
    done: "The owner has approved the merge, deploy, version and publish steps in writing.",
    next: "Ask the owner to approve the plan in docs/phase-8-release-plan.md. Nothing is carried out before that.",
  },
  {
    id: "ci_green",
    label: "CI green",
    done: "Every required check on the last pull request of the stack is green.",
    next: "Wait for CI on the top of the stack and fix any failing check before asking for approval.",
  },
  {
    id: "backup_verified",
    label: "Backup verified",
    done: "A recent nightly copy exists, opens with the backup key, and restores into a disposable database.",
    next: "Check the newest nightly copy (docs/backup.md) and record its day before any deploy.",
  },
  {
    id: "staging_verified",
    label: "Staging verified",
    done: "The candidate passed the Staging workflow: acceptance without NOT TESTED, and backup and restore.",
    next: "Push the candidate to staging and read the Staging workflow log (docs/staging.md).",
  },
  {
    id: "live_advisory_check",
    label: "Live dependency advisory check",
    done: "A live npm audit against the registry, or GitHub dependency alerts, was read and has no blocking advisory.",
    next: "Run a live npm audit or read GitHub dependency alerts; the offline audit of Phase 8.5 is not enough.",
  },
  {
    id: "rollback_target_recorded",
    label: "Rollback target recorded",
    done: "The version running on the live site now, and its tag, are written down as the way back.",
    next: "Read /api/health on the live site, and write down its version and tag (v0.56.1 today).",
  },
  {
    id: "version_chosen",
    label: "Version chosen",
    done: "The owner has chosen the next version number.",
    next: "Ask the owner for the next version number. Nothing here chooses one.",
  },
  {
    id: "release_notes_reviewed",
    label: "Release notes reviewed",
    done: "The owner has read the draft release notes and the CHANGELOG.md entries.",
    next: "Show the owner the draft notes from scripts/release-candidate-check.ts --draft-notes.",
  },
];

/** Each gate is done only when it is recorded as exactly true. Anything else is missing. */
export type GateRecord = Partial<Record<GateId, unknown>>;

export type GateResult = Gate & { ok: boolean };

export type PlannedPr = {
  number: number;
  title: string;
  /** The branch the pull request merges into. */
  base: string;
  /** The pull request's own branch. */
  head: string;
  draft: boolean;
  /** The owner approved merging this pull request. */
  approved: boolean;
};

export type OrderProblem = {
  code:
    | "duplicate"
    | "cycle"
    | "base_after_head"
    | "draft"
    | "not_approved"
    | "do_not_merge"
    | "separate_stack";
  message: string;
  prs: number[];
};

export type OrderResult = {
  ok: boolean;
  /** The pull requests in an order that merges every base before the pull request on it. */
  order: number[];
  problems: OrderProblem[];
};

export type ReleasePlanReport = {
  kind: "aperture-release-plan";
  status: "ready" | "blocked";
  execution: string;
  gates: GateResult[];
  missing: GateId[];
  mergeOrder: OrderResult;
  nextActions: string[];
};

/** Pull requests that must never be merged, whatever else is recorded. */
export const DO_NOT_MERGE_PRS: readonly number[] = [290];

/** The Phase 7 Polar stack, which stays separate from Phase 8 and disabled by default. */
export const PHASE_7_PRS: readonly number[] = [688, 691, 697, 698, 699];

const DO_NOT_MERGE_TITLE = /do[ -]?not[ -]?merge|don't merge|\[dnm\]|\bwip\b/i;

function isDone(value: unknown): boolean {
  return value === true;
}

/**
 * Checks a merge order. `prs` is the planned order, first merged first. A pull request whose base
 * is another listed pull request's head branch must come after that one.
 */
export function checkMergeOrder(prs: readonly PlannedPr[]): OrderResult {
  const problems: OrderProblem[] = [];
  const byHead = new Map<string, PlannedPr>();
  const seen = new Set<number>();

  for (const pr of prs) {
    if (seen.has(pr.number))
      problems.push({
        code: "duplicate",
        message: `#${pr.number} is listed more than once.`,
        prs: [pr.number],
      });
    seen.add(pr.number);
    if (byHead.has(pr.head))
      problems.push({
        code: "duplicate",
        message: `#${pr.number} and #${byHead.get(pr.head)!.number} both have the head branch ${pr.head}.`,
        prs: [byHead.get(pr.head)!.number, pr.number],
      });
    else byHead.set(pr.head, pr);
  }

  for (const pr of prs) {
    if (DO_NOT_MERGE_PRS.includes(pr.number) || DO_NOT_MERGE_TITLE.test(pr.title))
      problems.push({
        code: "do_not_merge",
        message: `#${pr.number} is marked do not merge and is never part of a release.`,
        prs: [pr.number],
      });
    if (PHASE_7_PRS.includes(pr.number))
      problems.push({
        code: "separate_stack",
        message: `#${pr.number} belongs to the Phase 7 Polar stack, which stays separate and needs its own approval.`,
        prs: [pr.number],
      });
    if (pr.draft)
      problems.push({
        code: "draft",
        message: `#${pr.number} is still a draft.`,
        prs: [pr.number],
      });
    if (pr.approved !== true)
      problems.push({
        code: "not_approved",
        message: `#${pr.number} is not approved by the owner for merging.`,
        prs: [pr.number],
      });
  }

  // Edge: the pull request that produces a base branch comes before the one built on it.
  const before = new Map<number, number[]>();
  const indegree = new Map<number, number>();
  for (const pr of prs) {
    before.set(pr.number, []);
    indegree.set(pr.number, 0);
  }
  const position = new Map<number, number>();
  prs.forEach((pr, i) => {
    if (!position.has(pr.number)) position.set(pr.number, i);
  });
  for (const pr of prs) {
    const parent = byHead.get(pr.base);
    if (!parent || parent.number === pr.number) continue;
    before.get(parent.number)!.push(pr.number);
    indegree.set(pr.number, indegree.get(pr.number)! + 1);
    if (position.get(parent.number)! > position.get(pr.number)!)
      problems.push({
        code: "base_after_head",
        message: `#${pr.number} is planned before #${parent.number}, whose branch ${parent.head} it is built on.`,
        prs: [parent.number, pr.number],
      });
  }
  for (const pr of prs) {
    const parent = byHead.get(pr.base);
    if (parent && parent.number === pr.number)
      problems.push({
        code: "cycle",
        message: `#${pr.number} is built on its own branch.`,
        prs: [pr.number],
      });
  }

  // Kahn's algorithm, keeping the planned order among pull requests that are free.
  const order: number[] = [];
  const remaining = new Set(prs.map((pr) => pr.number));
  while (remaining.size) {
    const free = [...remaining]
      .filter((n) => indegree.get(n) === 0)
      .sort((a, b) => position.get(a)! - position.get(b)!);
    const next = free[0];
    if (next === undefined) break;
    remaining.delete(next);
    order.push(next);
    for (const child of before.get(next) ?? []) indegree.set(child, indegree.get(child)! - 1);
  }
  if (remaining.size) {
    const cycle = [...remaining].sort((a, b) => a - b);
    if (
      !problems.some((p) => p.code === "cycle" && p.prs.length === 1 && cycle.includes(p.prs[0]!))
    )
      problems.push({
        code: "cycle",
        message: `These pull requests are built on each other in a cycle: ${cycle.map((n) => `#${n}`).join(", ")}.`,
        prs: cycle,
      });
  }

  return { ok: problems.length === 0, order, problems };
}

export function evaluateReleasePlan(input: {
  gates: GateRecord;
  prs: readonly PlannedPr[];
}): ReleasePlanReport {
  const gates: GateResult[] = GATES.map((gate) => ({
    ...gate,
    ok: isDone(input.gates[gate.id]),
  }));
  const missing = gates.filter((g) => !g.ok).map((g) => g.id);
  const mergeOrder = checkMergeOrder(input.prs);
  const status = missing.length === 0 && mergeOrder.ok ? "ready" : "blocked";

  const nextActions = gates.filter((g) => !g.ok).map((g) => g.next);
  for (const problem of mergeOrder.problems) nextActions.push(problem.message);
  if (status === "ready")
    nextActions.push(
      "Every gate is recorded as done. Each merge, deploy, tag and publish is still carried out by the owner, one step at a time.",
    );

  return {
    kind: "aperture-release-plan",
    status,
    execution:
      status === "ready"
        ? "Ready for the owner to carry out. This check carries nothing out."
        : "Blocked. Nothing is merged, deployed, rolled back, tagged or published without the owner's approval.",
    gates,
    missing,
    mergeOrder,
    nextActions,
  };
}

export function formatReleasePlan(report: ReleasePlanReport): string {
  const lines: string[] = [];
  lines.push(`Release plan gate: ${report.status.toUpperCase()}`);
  lines.push(report.execution);
  lines.push("");
  lines.push("Gates:");
  for (const gate of report.gates)
    lines.push(`  ${gate.ok ? "done   " : "missing"} ${gate.label}: ${gate.done}`);
  lines.push("");
  lines.push(
    `Merge order: ${report.mergeOrder.order.map((n) => `#${n}`).join(" → ") || "(none)"}${
      report.mergeOrder.ok ? "" : " (blocked)"
    }`,
  );
  for (const problem of report.mergeOrder.problems) lines.push(`  - ${problem.message}`);
  lines.push("");
  lines.push("Next:");
  for (const action of report.nextActions) lines.push(`  - ${action}`);
  lines.push("");
  lines.push("WRITTEN PLAN ONLY. This check reads a record and changes nothing.");
  return lines.join("\n") + "\n";
}

/**
 * The Phase 8 stack as it stands: every pull request is a draft, and none is approved for merging.
 * The Phase 8.6 pull request is the top of the stack.
 */
export const PHASE_8_STACK: readonly PlannedPr[] = [
  {
    number: 700,
    title: "feat: Phase 8.1 security and privacy audit for production readiness",
    base: "main",
    head: "feat/phase-8-1-security-privacy-audit",
    draft: true,
    approved: false,
  },
  {
    number: 701,
    title: "Phase 8.2: recovery exercise on disposable databases, with measured RPO and RTO",
    base: "feat/phase-8-1-security-privacy-audit",
    head: "feat/phase-8-2-recovery-rpo-rto",
    draft: true,
    approved: false,
  },
  {
    number: 703,
    title: "Phase 8.3: alerting, monitoring, health and incident/support runbooks",
    base: "feat/phase-8-2-recovery-rpo-rto",
    head: "feat/phase-8-3-alerting-runbooks",
    draft: true,
    approved: false,
  },
  {
    number: 704,
    title: "Phase 8.4: local load and soak checks with recorded limits",
    base: "feat/phase-8-3-alerting-runbooks",
    head: "feat/phase-8-4-load-soak-checks",
    draft: true,
    approved: false,
  },
  {
    number: 705,
    title:
      "Phase 8.5: release candidate comparison, dependency and reproducibility review, and draft release notes",
    base: "feat/phase-8-4-load-soak-checks",
    head: "feat/phase-8-5-release-candidate-review",
    draft: true,
    approved: false,
  },
  {
    number: 706,
    title: "Phase 8.6: written release plan and offline release-plan gate check",
    base: "feat/phase-8-5-release-candidate-review",
    head: "feat/phase-8-6-release-plan",
    draft: true,
    approved: false,
  },
];
