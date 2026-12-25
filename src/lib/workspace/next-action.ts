export type NextKind =
  | "wait"
  | "build"
  | "workers"
  | "notes"
  | "reviewer"
  | "review"
  | "apply"
  | "fix"
  | "send"
  | "crew"
  | "compose";

export type NextAction = {
  kind: NextKind;
  title: string;
  detail: string;
  cta: string;
  /** A second choice, when the main one is not the only sensible move. */
  altKind?: NextKind;
  altCta?: string;
  /** Set when the title is the check verdict: green for safe, red for held. */
  tone?: "ok" | "danger";
};

export function nextAction(input: {
  running: boolean;
  awaiting: boolean;
  pending: number;
  workerCount: number;
  crewModels: number;
  /** The person's own models by name, those at work first: two of them can make a crew. */
  models: readonly string[];
  messages: number;
  noteCount?: number;
  /** A staged file the person changed at the same lines, and where: Apply waits until they pick. */
  clash?: string;
  reviewerLabel?: string;
  /** Settled check results for the staged change. Absent while nothing is staged. */
  checks?: "running" | "clear" | "failed";
  /** What applying the change drops (`dropNote`): said first, since the button that does it is beside it. */
  drops?: string | null;
  /** Every staged edit has already had its review pass. */
  reviewed?: boolean;
  /** Set when no model could look at the diff again: a recorded run has none. */
  noReviewer?: boolean;
  /** Files of applied changes that the project's repository on GitHub does not have yet. */
  unsent?: number;
  /**
   * The check strip's verdict headline ("Safe to apply: …", "Held back: …").
   * Composer says the same sentence as the strip instead of a second, vaguer one.
   */
  verdict?: string;
}): NextAction {
  const verdict = input.verdict?.trim() || undefined;
  const { drops } = input;
  /** Safe to apply, in green. What goes with the change is no part of that: it comes first, in plain ink. */
  const safe = (title: string) => {
    if (drops) return { title: `${drops}. ${title}` };
    return verdict ? { title, tone: "ok" as const } : { title };
  };
  if (input.running) {
    return {
      kind: "wait",
      title: "Composer is working",
      detail: "Steer in the box if you want to add a follow-up.",
      cta: "Wait",
    };
  }
  if (input.awaiting && input.workerCount >= 2) {
    return {
      kind: "workers",
      title: `Run ${input.workerCount} workers on this plan`,
      detail: "Each owns a file group. Nothing starts until you confirm.",
      cta: `Confirm ${input.workerCount}`,
    };
  }
  if (input.awaiting) {
    return {
      kind: "build",
      title: "Build this plan",
      detail: "One builder. Diffs still wait for Apply.",
      cta: "Build it",
    };
  }
  if (input.pending > 0 && input.clash) {
    return {
      kind: "review",
      title: "Choose which lines to keep",
      detail: input.clash,
      cta: "Open file",
    };
  }
  if (input.pending > 0 && (input.noteCount ?? 0) > 0) {
    const n = input.noteCount ?? 0;
    return {
      kind: "notes",
      title: `Send ${n} ${n === 1 ? "note" : "notes"} to Composer`,
      detail: "Apply is blocked until you send or dismiss the notes.",
      cta: "Send notes",
    };
  }
  if (input.pending > 0 && input.checks === "failed") {
    return {
      kind: "fix",
      title: verdict ?? "A check failed — send it back, or remember it",
      detail: `Send it back to Composer, or apply and remember the failure.${drops ? ` ${drops}.` : ""}`,
      ...(verdict ? { tone: "danger" as const } : {}),
      cta: "Send back",
      altKind: "apply",
      altCta: "Apply anyway",
    };
  }
  if (input.pending > 0 && input.checks === "clear" && !input.reviewed && !input.noReviewer) {
    return {
      kind: "reviewer",
      ...safe(`${verdict ?? "Checks done"}. Review the diff?`),
      detail:
        "One pass. A comment only where something is wrong. Dismiss it and it will not come back.",
      cta: "Review",
      // The checks are in, so skipping the review is not a risk: "anyway" is kept for a red check.
      altKind: "apply",
      altCta: drops ? "Keep now" : "Apply now",
    };
  }
  if (input.pending > 0 && input.checks === "clear") {
    return {
      kind: "apply",
      ...safe(verdict ?? `Apply ${input.pending} staged ${input.pending === 1 ? "file" : "files"}`),
      detail: "Checks are in. Amber means that failure was already there.",
      cta: drops ? "Keep this" : "Apply",
    };
  }
  if (input.pending > 0 && input.crewModels >= 2 && (input.noteCount ?? 0) === 0) {
    return {
      kind: "reviewer",
      title: `${input.reviewerLabel ?? "Crew"} reviews these diffs`,
      detail: "Notes only. Diffs stay staged until you Apply.",
      cta: "Confirm review",
    };
  }
  if (input.pending > 0) {
    return {
      kind: "review",
      title: `Review ${input.pending} staged ${input.pending === 1 ? "file" : "files"}`,
      detail: "F8 jumps between hunks. Apply when the checks are clear.",
      cta: "Open review",
    };
  }
  if (input.unsent) {
    return {
      kind: "send",
      title: `Not on GitHub yet: ${input.unsent} ${input.unsent === 1 ? "file" : "files"}`,
      detail: "Push them, or open a pull request.",
      cta: "Send to GitHub",
    };
  }
  if (input.models.length >= 2 && input.crewModels < 2) {
    return {
      kind: "crew",
      title: `Put ${input.models[0]} and ${input.models[1]} on this project`,
      detail: "Toggle seats in Crew. Plan with one, confirm workers to split the build.",
      cta: "Show crew",
    };
  }
  if (input.messages === 0) {
    return {
      kind: "compose",
      title: "Describe the change",
      detail: "Composer plans first. Use @ or Auto-context.",
      cta: "Focus",
    };
  }
  return {
    kind: "compose",
    title: "Iterate or ask",
    detail: "/review staged work, or describe the next change.",
    cta: "Focus",
  };
}

/**
 * The one next move the composer button takes when the box is empty.
 * Build it, Send back, and Apply. A clear, settled diff is Apply even when a
 * review is still offered beside it. A typed message still sends as itself.
 * Notes and confirming workers stay their own controls.
 */
export function composerVerb(
  kind: NextKind,
  boxEmpty: boolean,
  altKind?: NextKind,
): "build" | "fix" | "apply" | null {
  if (!boxEmpty) return null;
  if (kind === "build" || kind === "fix" || kind === "apply") return kind;
  if (kind === "reviewer" && altKind === "apply") return "apply";
  return null;
}
