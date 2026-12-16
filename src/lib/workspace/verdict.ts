import type { CheckStatus } from "./checks.ts";

/**
 * What the check strip says first. One sentence a person can act on, built
 * from the same rows as the chips, so the headline can never disagree with
 * them. It never changes what Apply allows: that stays `canApply`.
 */
export type Verdict = {
  state: "checking" | "safe" | "held";
  /** Checks that ran or are running. A skipped check ("a dash") did not run, so it is not counted. */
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
  headline: string;
  /** The line under the headline: amber and skipped checks, or why Apply is waiting. */
  detail: string;
};

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export function checkVerdict(rows: Array<{ status: CheckStatus; detail?: string }>): Verdict {
  const count = (status: CheckStatus) => rows.filter((row) => row.status === status).length;
  const skipped = count("skip");
  const total = rows.length - skipped;
  const passed = count("pass");
  const failed = count("fail");
  const warns = rows.filter((row) => row.status === "warn");
  // No detail (an older caller): an amber row stays "already failing", as before.
  const alreadyFailing = warns.filter(
    (row) => !row.detail || /^Already failing\b/i.test(row.detail),
  ).length;
  const alreadyThere = warns.filter(
    (row) => !!row.detail && /^Already there\b/i.test(row.detail),
  ).length;
  const worthALook = warns.length - alreadyFailing - alreadyThere;
  const running = count("running");
  const state: Verdict["state"] = failed > 0 ? "held" : running > 0 ? "checking" : "safe";
  const noun = plural(total, "check", "checks");

  // An amber check that was already failing is not counted against the change.
  // A warning that is only worth a look is named as that, not as a failure.
  let headline: string;
  const settled = running === 0;
  if (state === "held" && !settled)
    headline = `Checking: ${total - running} of ${total} done, ${failed} failing so far`;
  else if (state === "held") headline = `Held back: this change fails ${failed} of ${total} ${noun}`;
  else if (state === "checking") headline = `Checking: ${total - running} of ${total} done`;
  else if (total === 0) headline = "Nothing to check here";
  else if (alreadyFailing > 0 || alreadyThere > 0 || worthALook > 0) {
    const bits = [`${passed} passed`];
    if (alreadyFailing > 0) bits.push(`${alreadyFailing} already failing`);
    if (alreadyThere > 0) bits.push(`${alreadyThere} already there`);
    if (worthALook > 0) bits.push(`${worthALook} worth a look`);
    headline = `Safe to apply: nothing new fails (${bits.join(", ")})`;
  } else if (total === 1) headline = "Safe to apply: the 1 check passed";
  else headline = `Safe to apply: all ${total} checks passed`;

  const notes: string[] = [];
  if (state === "held") notes.push("Apply is held until it is fixed.");
  if (state === "checking") notes.push("Apply unlocks when every check is in.");
  if (state === "held" && !settled) notes.push(`${running} still checking`);
  if (alreadyFailing > 0) notes.push(`${alreadyFailing} already failing before this change, not caused by it`);
  if (alreadyThere > 0) notes.push(`${alreadyThere} already there before this change, not caused by it`);
  if (worthALook > 0) notes.push(`${worthALook} worth a look`);
  if (skipped > 0) notes.push(`${skipped} could not run`);

  return { state, total, passed, failed, alreadyFailing, running, skipped, settled, headline, detail: notes.join(" · ") };
}

/** The one Apply button's words: how many files it writes, or which copy it keeps. */
export function applyLabel(files: number, copies: number): string {
  if (copies > 1) return "Keep this copy";
  return `Apply ${files} ${plural(files, "file", "files")}`;
}

/**
 * Why the Apply button is disabled, or null when it may be pressed. The same
 * rules the store enforces; this only says them out loud.
 */
export function applyBlockReason(input: {
  agentRunning: boolean;
  checks: "running" | "clear" | "failed" | null | undefined;
  notes: number;
}): string | null {
  if (input.agentRunning) return "Wait until this turn finishes";
  if (!input.checks || input.checks === "running") return "Waiting for the checks";
  if (input.checks === "failed") return "A check is red";
  if (input.notes > 0) return "Send or dismiss notes first";
  return null;
}

/**
 * Apply anyway on a held change asks once, naming what you would be keeping,
 * so the override is a choice rather than a slip.
 */
export function applyAnywayQuestion(failed: number): string {
  const n = Math.max(1, failed);
  return `Apply with ${n} failing ${plural(n, "check", "checks")}? The change goes into your files as it is.`;
}
