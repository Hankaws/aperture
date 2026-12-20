/**
 * The quota gate in front of the runner.
 *
 * A run bills real compute, so this is the one place that decides whether one
 * may happen: plan allowance, monthly count, and a configured backend. It answers
 * in the agent's own terms, because its reply is what the model reads next.
 */
import { effectivePlan, runPeriod, type BillingRow } from "../billing/subscription.ts";
import { spendOwnerId } from "../auth/visitor.ts";
import {
  approvalForRun,
  clampTimeout,
  planRun,
  runnableScripts,
  sandboxAsk,
  SANDBOX_ALLOWED_DOMAINS,
  sandboxEnv,
} from "./policy.ts";
import { checkAllowance, consumeSandboxRun, loadSandboxQuota } from "./quota.ts";
import { formatOutcome, type RunOutcome, type SandboxRunner } from "./runner.ts";
import type { WorkspaceFiles } from "../workspace/sync.ts";

export { checkAllowance, type RunGate } from "./quota.ts";

export type RunContext = {
  userId: string;
  runner: SandboxRunner | null;
  files: WorkspaceFiles;
  signal?: AbortSignal;
  /** One-time server-issued approval, bound to this exact workspace and command. */
  approvalId?: string;
};

/**
 * Run one script and answer as the agent should read it.
 *
 * Never throws: an unavailable backend, a spent allowance and a failing test
 * all come back as text the next step can act on.
 */
export async function runScript(
  ctx: RunContext,
  script: string,
  timeoutMs?: number,
): Promise<{ text: string; passed: boolean; counted: boolean; ran: boolean; full?: string }> {
  const plan = planRun(ctx.files, script);
  if (!plan.ok) return { text: plan.error, passed: false, counted: false, ran: false };

  const ask = sandboxAsk(ctx.files, script);
  if (ask && !ctx.approvalId) {
    return {
      text: `Needs approval before it runs: \`${script}\` would reach ${ask.hosts.join(", ")}, outside the package registries. The script is \`${ask.body}\`. It does not run until the person allows that card.`,
      passed: false,
      counted: false,
      ran: false,
    };
  }
  const network = [...SANDBOX_ALLOWED_DOMAINS, ...(ask && ctx.approvalId ? ask.hosts : [])];
  const gateRun = approvalForRun({
    env: sandboxEnv(),
    network,
    approved: Boolean(ctx.approvalId),
  });
  if (!gateRun.ok) return { text: gateRun.reason, passed: false, counted: false, ran: false };

  if (!ctx.runner) {
    return {
      text:
        "No sandbox is configured, so this project cannot be run here. " +
        `Verify by reading the code instead. Runnable scripts would be: ${runnableScripts(ctx.files).join(", ") || "none"}.`,
      passed: false,
      counted: false,
      ran: false,
    };
  }

  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const query = sql.query.bind(sql);
  // Runs bill the operator: anonymous visitors share one monthly allowance.
  const payer = spendOwnerId(ctx.userId);
  const rows = await sql<BillingRow>`
    select plan, billing_subscription_id, billing_status, billing_period_end, billing_cancel_at,
           billing_past_due_since
    from user_settings where user_id = ${payer}
  `;
  const accountPlan = effectivePlan(rows[0]);
  const period = runPeriod();
  const quota = await loadSandboxQuota(query, payer, accountPlan, period);
  const gate = checkAllowance(accountPlan, quota.used, quota.period, period, quota.seats);
  if (!gate.ok) return { text: gate.reason, passed: false, counted: false, ran: false };

  // Validate and consume the one-time approval before charging the run quota. A stale or
  // cross-user token must not spend a sandbox slot; a concurrent quota race may require reapproval.
  if (ask) {
    if (!ctx.approvalId) {
      return {
        text: "Needs a fresh approval before this script can run.",
        passed: false,
        counted: false,
        ran: false,
      };
    }
    const { consumeScopedSandboxApproval } = await import("./approval.server");
    const approved = await consumeScopedSandboxApproval(sql, {
      approvalId: ctx.approvalId,
      // Approvals belong to the actual caller, not the shared billing payer.
      // Anonymous visitors share spend with dev-user but must not share approval identity.
      userId: ctx.userId,
      files: ctx.files,
      script,
    });
    if (!approved) {
      return {
        text: "Approval expired or no longer matches this script and workspace. Review the card and approve again.",
        passed: false,
        counted: false,
        ran: false,
      };
    }
  }

  // Count before running: a crash mid-run must not hand out a free retry loop.
  // consumeSandboxRun also refuses if a concurrent request took the last slot.
  const counted = await consumeSandboxRun(query, payer, quota, period);
  if (!counted) {
    return {
      text: `Out of sandbox runs for this month (${quota.cap}). They start again on the 1st, 00:00 UTC. Tests still run free in your browser.`,
      passed: false,
      counted: false,
      ran: false,
    };
  }

  const outcome: RunOutcome = await ctx.runner.run({
    files: ctx.files,
    steps: plan.steps,
    env: sandboxEnv(),
    timeoutMs: clampTimeout(timeoutMs),
    signal: ctx.signal,
    network,
    approved: Boolean(ctx.approvalId),
  });
  const text = formatOutcome(outcome);
  const full = formatOutcome(outcome, true);
  return {
    text,
    // The whole log, when the agent was shown only its end: it can read the rest back.
    ...(full.length > text.length ? { full } : {}),
    passed: outcome.ok && outcome.steps.every((s) => s.exitCode === 0),
    counted: true,
    // Billed either way, but a sandbox that never started ran none of the project's code.
    ran: outcome.ok,
  };
}

/** The configured backend, or null when running is unavailable. */
export async function resolveRunner(): Promise<SandboxRunner | null> {
  const { isConfigured, VercelSandboxRunner } = await import("./vercel.server");
  return isConfigured() ? new VercelSandboxRunner() : null;
}
