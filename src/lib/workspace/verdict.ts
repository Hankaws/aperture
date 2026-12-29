import type { CheckStatus } from "./checks.ts";

/**
 * What the check strip says first. One sentence a person can act on, built
 * from the same rows as the chips, so the headline can never disagree with
 * them. It never changes what Apply allows: that stays `canApply`.
 */
export type Verdict = {
  /**
   * "choose": nothing fails, but the person still has to pick lines, and the checks ran with one side only.
   * "reload": nothing fails, but a check could not load, and it runs once the page is loaded again.
   */
  state: "checking" | "safe" | "choose" | "held" | "reload";
  /** Checks that ran or are running. A skipped check ("a dash") did not run, nor did one that did not load. */
  total: number;
  passed: number;
  failed: number;
  /** Failing the same way before this change (amber). Not a pass, and not a block. */
  alreadyFailing: number;
  running: number;
  skipped: number;
  /**
   * Every check that runs has finished. A red row already holds Apply back ("held"), but
   * until the rest are in the headline does not say how many fail: that count would change.
   */
  settled: boolean;
  /** Nothing fails, and there is still a note to read or a line to choose: not said as safe, since a note can say that it is not. */
  open: boolean;
  headline: string;
  /** The line under the headline: amber and skipped checks, or why Apply is waiting. */
  detail: string;
};

function nounFor(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/** What a change waits for beside its checks. */
type Waiting = { notes: number; clashes: number };

export function checkVerdict(
  rows: Array<{ status: CheckStatus; unloaded?: true }>,
  { notes, clashes }: Waiting = { notes: 0, clashes: 0 },
): Verdict {
  const count = (status: CheckStatus) => rows.filter((row) => row.status === status).length;
  const skipped = count("skip");
  const unloaded = rows.filter((row) => row.unloaded && row.status === "running").length;
  const total = rows.length - skipped - unloaded;
  const passed = count("pass");
  const failed = count("fail");
  const alreadyFailing = count("warn");
  const running = count("running") - unloaded;
  const state: Verdict["state"] =
    failed > 0
      ? "held"
      : running > 0
        ? "checking"
        : unloaded > 0
          ? "reload"
          : clashes > 0
            ? "choose"
            : "safe";
  const noun = nounFor(total, "check", "checks");

  // An amber check was failing before this change, so the headline never counts it
  // against the change: "5 of 6 passed" read as if the change broke the sixth.
  let headline: string;
  const settled = running === 0 && state !== "reload";
  if (state === "held" && !settled)
    headline = `Checking: ${total - running} of ${total} done, ${failed} failing so far`;
  else if (state === "held")
    headline = `Held back: this change fails ${failed} of ${total} ${noun}`;
  else if (state === "checking") headline = `Checking: ${total - running} of ${total} done`;
  else if (state === "reload") headline = "Reload the page to finish the checks";
  else if (state === "choose") headline = "Choose which lines to keep";
  else if (total === 0) headline = "Nothing to check here";
  else if (alreadyFailing > 0)
    headline = `Safe to apply: nothing new fails (${passed} passed, ${alreadyFailing} already failing)`;
  else if (total === 1) headline = "Safe to apply: the 1 check passed";
  else headline = `Safe to apply: all ${total} checks passed`;

  const lines: string[] = [];
  // A line still to be chosen comes first: the checks ran with the change's lines only, not with yours.
  const open = (state === "safe" || state === "choose") && notes + clashes > 0;
  if (state === "choose") {
    if (total > 0)
      lines.push("Nothing new fails with the change's lines. Yours were not checked yet.");
  } else if (open) {
    if (total > 0) lines.push(`${passed} ${nounFor(passed, "check", "checks")} passed`);
    headline = `Before you apply: read ${notes === 1 ? "the note" : `the ${notes} notes`}`;
  }
  if (state === "held") lines.push("Apply is held until it is fixed.");
  if (state === "checking") lines.push("Apply unlocks when every check is in.");
  if (state === "held" && !settled) lines.push(`${running} still checking`);
  if (unloaded > 0 && running === 0) lines.push(`${unloaded} did not load`);
  if (state === "reload") lines.push("Your change stays staged");
  if (alreadyFailing > 0)
    lines.push(`${alreadyFailing} already failing before this change, not caused by it`);
  if (skipped > 0) lines.push(`${skipped} could not run`);

  return {
    state,
    total,
    passed,
    failed,
    alreadyFailing,
    running,
    skipped,
    settled,
    open,
    headline,
    detail: lines.join(" · "),
  };
}

/** The check as four counts: red, already failing, already fine, still waiting. */
export type CheckPicture = {
  red: number;
  before: number;
  fine: number;
  waiting: number;
};

export type PictureTile = {
  key: keyof CheckPicture;
  label: string;
  value: number;
  detail: string;
};

export function pictureOf(
  verdict: Pick<Verdict, "failed" | "alreadyFailing" | "passed" | "running">,
): CheckPicture {
  return {
    red: verdict.failed,
    before: verdict.alreadyFailing,
    fine: verdict.passed,
    waiting: verdict.running,
  };
}

/** What stays with a change once it is applied: how its checks stood at that moment. */
export function appliedLine({ red, before, fine }: CheckPicture): string {
  if (red > 0) return `Applied with ${red} failing ${nounFor(red, "check", "checks")}`;
  if (before > 0) return `Checked: nothing new fails (${fine} passed, ${before} already failing)`;
  if (fine === 0) return "Applied. There was nothing to check";
  if (fine === 1) return "Checked: the 1 check passed";
  return `Checked: all ${fine} checks passed`;
}

/** The tiles worth showing. A zero is left out: a picture of nothing is the headline's job. */
export function pictureTiles(picture: CheckPicture): PictureTile[] {
  const tiles: PictureTile[] = [];
  if (picture.red > 0)
    tiles.push({
      key: "red",
      label: "Red",
      value: picture.red,
      detail: "failing on this change",
    });
  if (picture.before > 0)
    tiles.push({
      key: "before",
      label: "Already failing",
      value: picture.before,
      detail: "failing before this change",
    });
  if (picture.fine > 0)
    tiles.push({
      key: "fine",
      label: "Already there",
      value: picture.fine,
      detail: "passing, left as they were",
    });
  if (picture.waiting > 0)
    tiles.push({
      key: "waiting",
      label: "Waiting",
      value: picture.waiting,
      detail: "still checking",
    });
  return tiles;
}

export function pictureKey(picture: CheckPicture | null | undefined): string {
  if (!picture) return "";
  return `${picture.red}:${picture.before}:${picture.fine}:${picture.waiting}`;
}

/** The one Apply button's words: how many files it writes, or that it is a choice, since another change goes with it. */
export function applyLabel(files: number, drops: boolean): string {
  if (drops) return "Keep this copy";
  return `Apply ${files} ${nounFor(files, "file", "files")}`;
}

/**
 * Why the Apply button is disabled, or null when it may be pressed. The same
 * rules the store enforces; this only says them out loud.
 */
export function applyBlockReason(input: {
  agentRunning: boolean;
  checks: "running" | "clear" | "failed" | null | undefined;
  notes: number;
  /** Files in which the person has to pick lines first. */
  clashes: number;
}): string | null {
  if (input.agentRunning) return "Wait until this turn finishes";
  if (!input.checks || input.checks === "running") return "Waiting for the checks";
  if (input.checks === "failed") return "A check is red";
  if (input.clashes > 0) return "Choose which lines to keep first";
  if (input.notes > 0) return "Send or dismiss notes first";
  return null;
}

/**
 * Apply anyway on a held change asks once, naming what you would be keeping,
 * and what goes with that (`dropNote`), so the override is a choice rather than a slip.
 */
export function applyAnywayQuestion(failed: number, drops: string | null = null): string {
  const n = Math.max(1, failed);
  return `Apply with ${n} failing ${nounFor(n, "check", "checks")}? The change goes into your files as it is.${drops ? ` ${drops}.` : ""}`;
}
