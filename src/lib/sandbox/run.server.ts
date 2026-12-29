/**
 * The quota gate in front of the runner.
 *
 * A run bills real compute, so this is the one place that decides whether one
 * may happen: plan allowance, monthly count, and a configured backend. It answers
 * in the agent's own terms, because its reply is what the model reads next.
 */
import { accountPlan, type SeatRow } from "../billing/seat-plan.ts";
import { runPeriod } from "../billing/subscription.ts";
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
import type { Sql } from "@/lib/db";
import type { WorkspaceFiles } from "../workspace/sync.ts";
import { operatorCredentialFloor } from "../security/credential-floor.ts";
import { sanitizeFileMap } from "../security/redact.ts";
import { APPROVAL_EXPIRED, validApprovalId } from "./approval.ts";

export { checkAllowance, type RunGate } from "./quota.ts";

export type RunContext = {
  userId: string;
  runner: SandboxRunner | null;
  files: WorkspaceFiles;
  signal?: AbortSignal;
  /** A person approved a run that would otherwise be refused. The closed env never needs it. */
  approvalId?: string;
  projectId?: string | null;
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
  database?: Sql,
): Promise<{ text: string; passed: boolean; counted: boolean; ran: boolean; full?: string }> {
  const files = sanitizeFileMap(ctx.files);
  const plan = planRun(files, script);
  if (!plan.ok) return { text: plan.error, passed: false, counted: false, ran: false };

  const ask = sandboxAsk(files, script);
  if (ask && !validApprovalId(ctx.approvalId)) {
    return {
      text: `Needs approval before it runs: \`${script}\` would reach ${ask.hosts.join(", ")}, outside the package registries. The script is \`${ask.body}\`. It does not run until the person allows that card.`,
      passed: false,
      counted: false,
      ran: false,
    };
  }
  // Do not widen the runner's network until the durable token is consumed.
  const network = [...SANDBOX_ALLOWED_DOMAINS];

  if (!ctx.runner) {
    return {
      text:
        "No sandbox is configured, so this project cannot be run here. " +
        `Verify by reading the code instead. Runnable scripts would be: ${runnableScripts(files).join(", ") || "none"}.`,
      passed: false,
      counted: false,
      ran: false,
    };
  }

  const sql = database ?? (await (await import("@/lib/db")).getSql());
  const query = sql.query.bind(sql);
  if (ctx.projectId) {
    const allowed = await sql.query(
      `select p.id from user_projects p
        left join project_execution_policies ep on ep.user_id=p.user_id and ep.project_id=p.id
        where p.id=$1 and p.user_id=$2 and coalesce(ep.allow_scripts,true)
          and not aperture_project_held(p.user_id,p.id,$3::timestamptz)`,
      [ctx.projectId, ctx.userId, operatorCredentialFloor()],
    );
    if (!allowed.length)
      return {
        text: "Blocked by this project's execution policy or unavailable project.",
        passed: false,
        counted: false,
        ran: false,
      };
  }
  // Runs bill the operator: anonymous visitors share one monthly allowance.
  const payer = spendOwnerId(ctx.userId);
  const rows = await sql.query<SeatRow>(
    `select plan, billing_subscription_id, billing_status, billing_period_end, billing_cancel_at,
           billing_past_due_since, billing_org_id
    from user_settings where user_id = $1`,
    [payer],
  );
  const planId = await accountPlan(query, payer, rows[0]);
  const period = runPeriod();
  const quota = await loadSandboxQuota(query, payer, planId, period);
  const gate = checkAllowance(planId, quota.used, quota.period, period, quota.seats);
  if (!gate.ok) return { text: gate.reason, passed: false, counted: false, ran: false };

  // Hosted deployments also check the account's server-side entitlements here,
  // before any approval is spent or run is counted. Self-hosted mode skips it.
  const { authorizeSandboxRun } = await import("../billing/enforcement.server.ts");
  const entitled = await authorizeSandboxRun(ctx.userId, { database: sql });
  if (!entitled.ok) return { text: entitled.error, passed: false, counted: false, ran: false };

  if (ctx.signal?.aborted) return { text: "Stopped.", passed: false, counted: false, ran: false };
  let approved = false;
  if (ask) {
    const { consumeScopedSandboxApproval } = await import("./approval.server.ts");
    approved = await consumeScopedSandboxApproval(sql, {
      approvalId: ctx.approvalId!,
      userId: ctx.userId,
      projectId: ctx.projectId ?? null,
      files,
      script,
    });
    if (!approved)
      return {
        text: APPROVAL_EXPIRED + " Review the card and approve again.",
        passed: false,
        counted: false,
        ran: false,
      };
    network.push(...ask.hosts);
  }
  if (ctx.signal?.aborted) return { text: "Stopped.", passed: false, counted: false, ran: false };
  const gateRun = approvalForRun({ env: sandboxEnv(), network, approved });
  if (!gateRun.ok) return { text: gateRun.reason, passed: false, counted: false, ran: false };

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
    files,
    steps: plan.steps,
    env: sandboxEnv(),
    timeoutMs: clampTimeout(timeoutMs),
    signal: ctx.signal,
    network,
    approved,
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
