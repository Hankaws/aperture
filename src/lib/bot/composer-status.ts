/**
 * Your bot, taking over a change in the editor: it hands the job to
 * Composer and follows it in its own panel, from the edit to the checks to
 * your Apply. Pure, for tests: the editor reports Composer's state
 * (`summon-bridge.ts`) and the bot's panel shows it (`private-chat.tsx`).
 */
import type { CheckPicture } from "@/lib/workspace/verdict";

/** What Composer is doing, as the editor reports it. */
export type ComposerStatus = {
  running: boolean;
  /** How many replies Composer's thread has: a hand-off follows those after its own count. */
  replies: number;
  /** The files its change touches, waiting for Apply. Empty while another change is on screen. */
  staged: string[];
  /** Its change waits, and another one is on screen: that one is not for the bot to apply or discard. */
  aside: boolean;
  /** Nothing of its change waits any more, wherever that was settled. Null while some does, or it made none. */
  ended: "applied" | "discarded" | null;
  /** What applying the change drops, in the review strip's words. */
  drops: string | null;
  /** Staged files Composer left a note on, to read before Apply. */
  notes: number;
  /** Staged files in which the person changed the same lines: they pick before Apply. */
  choices: number;
  /** The checks on the staged change; null before they start. */
  checks: "running" | "clear" | "failed" | null;
  /** What failed, when a check did. */
  detail: string | null;
  /** The first line of Composer's newest reply. */
  latest: string | null;
  /** Why the hand-off could not run: no model key, signed out, the plan. */
  blocked: string | null;
  /** The check as four counts, when the strip has them. */
  picture?: CheckPicture | null;
};

export const IDLE_COMPOSER: ComposerStatus = {
  running: false,
  replies: 0,
  staged: [],
  aside: false,
  ended: null,
  drops: null,
  notes: 0,
  choices: 0,
  checks: null,
  detail: null,
  latest: null,
  blocked: null,
};

export type HandoffStage =
  | "sent"
  | "working"
  | "checking"
  | "aside"
  | "ready"
  | "failed"
  | "notes"
  | "choose"
  | "answered"
  | "blocked"
  | "applied"
  | "discarded";

export type StepState = "done" | "active" | "todo" | "failed";

export type HandoffView = {
  stage: HandoffStage;
  /** One line on where it stands. */
  title: string;
  steps: Array<{ label: string; state: StepState }>;
};

const files = (n: number) => `${n} ${n === 1 ? "file" : "files"}`;

/**
 * Where a hand-off stands: from Composer's state, how many replies its
 * thread had when the job was handed over (`since`), and what the person
 * did with it here, for when the chat no longer has it (`told`). A change
 * that waits is not over: after an Undo it waits again.
 */
export function handoffView(
  s: ComposerStatus,
  since: number,
  told: "applied" | "discarded" | null = null,
): HandoffView {
  // Before Composer's first reply, the chat only knows how the same task ended the time before.
  const settled = s.replies === since ? null : s.ended;
  const ended = s.staged.length > 0 || s.aside ? null : (settled ?? told);
  const stage: HandoffStage = ended
    ? ended
    : s.blocked
      ? "blocked"
      : s.running
        ? "working"
        : s.aside
          ? "aside"
          : s.staged.length > 0
            ? s.checks === "failed"
              ? "failed"
              : s.checks === "clear"
                ? s.choices > 0
                  ? "choose"
                  : s.notes > 0
                    ? "notes"
                    : "ready"
                : "checking"
            : s.replies > since
              ? "answered"
              : "sent";
  const n = s.staged.length;
  const title: Record<HandoffStage, string> = {
    sent: "Handing it to Composer…",
    working: "Composer is making the change…",
    checking: `Checking the change to ${files(n)}…`,
    aside: "The change is made. Another one is on screen now.",
    // As Composer's own verdict: safe to apply, which is not every check green (one may have failed before).
    ready: `Ready: ${files(n)} changed and checked, safe to apply.`,
    failed: `A check failed on the change${s.detail ? `: ${s.detail}` : "."}`,
    notes: `Ready, with ${s.notes === 1 ? "a note" : `${s.notes} notes`} from Composer to read first.`,
    choose: `Ready, once you choose which lines to keep in ${files(s.choices)}.`,
    answered: s.latest
      ? `Composer answered: ${s.latest}`
      : "Composer finished without changing a file.",
    blocked: s.blocked ?? "Composer cannot run yet.",
    applied: "Applied to your files. Undo is in Composer's history.",
    discarded: "Discarded. None of it is in your files.",
  };
  // Handed over, made, checked, applied: how far each stage got.
  const table: Record<HandoffStage, [StepState, StepState, StepState, StepState]> = {
    sent: ["done", "active", "todo", "todo"],
    working: ["done", "active", "todo", "todo"],
    checking: ["done", "done", "active", "todo"],
    aside: ["done", "done", "todo", "todo"],
    ready: ["done", "done", "done", "active"],
    notes: ["done", "done", "done", "active"],
    choose: ["done", "done", "done", "active"],
    failed: ["done", "done", "failed", "todo"],
    answered: ["done", "done", "todo", "todo"],
    blocked: ["failed", "todo", "todo", "todo"],
    applied: ["done", "done", "done", "done"],
    discarded: ["done", "done", "done", "todo"],
  };
  const labels = [
    stage === "blocked" ? "Composer could not start" : "Handed to Composer",
    "Make the change",
    "Check it: parses, imports, types, preview, tests",
    "Your Apply",
  ];
  const steps = labels.map((label, i) => ({ label, state: table[stage][i]! }));
  return { stage, title: title[stage], steps };
}
