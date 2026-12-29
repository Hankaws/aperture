/**
 * Sandbox monthly allowance: Pro is 70 runs on the account. Team is 200 runs
 * per seat, pooled on the billing org (200 × seats, one shared counter).
 *
 * A Team account that has not created its team yet counts on user_settings,
 * with the seats its subscription pays for, or one when nobody said how many.
 */
import { planById, sandboxAllowance, type PlanId } from "../billing/plans.ts";
import { runPeriod } from "../billing/subscription.ts";

export type Query = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

export type RunGate = { ok: true; remaining: number } | { ok: false; reason: string };

export type SandboxQuota = {
  cap: number;
  used: number;
  period: string;
  /** When set, usage is stored on billing_orgs, not user_settings. */
  orgId: string | null;
  seats: number;
};

/** Pure half of the gate, so the counting rules are testable without a database. */
export function checkAllowance(
  plan: PlanId,
  used: number,
  period: string,
  thisPeriod = runPeriod(),
  seats = 1,
): RunGate {
  const cap = sandboxAllowance(planById(plan), seats);
  if (cap <= 0) {
    return {
      ok: false,
      reason:
        "The server sandbox is not on this plan. Tests run free in your browser, or in your own CI with Agent Check.",
    };
  }
  const counted = period === thisPeriod ? used : 0;
  if (counted >= cap) {
    return {
      ok: false,
      reason: `Out of sandbox runs for this month (${cap}). They start again on the 1st, 00:00 UTC. Tests still run free in your browser.`,
    };
  }
  return { ok: true, remaining: cap - counted - 1 };
}

export type SandboxAccountRow = {
  sandbox_runs_used?: unknown;
  sandbox_run_period?: string | null;
  billing_seats?: unknown;
  billing_org_id?: string | null;
  billing_org_seats?: unknown;
  billing_org_sandbox_runs_used?: unknown;
  billing_org_sandbox_run_period?: string | null;
};

function asInt(value: unknown, fallback: number): number {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "bigint"
        ? Number(value)
        : Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * The cap and used count an account should see: the org pool on Team when
 * the account belongs to one, otherwise the account's own counter and the
 * seats it pays for.
 */
export function quotaFromRow(
  plan: PlanId,
  row: SandboxAccountRow | null | undefined,
  thisPeriod = runPeriod(),
): SandboxQuota {
  const orgId = row?.billing_org_id ?? null;
  const pooled = plan === "team" && Boolean(orgId);
  const seats = Math.max(1, asInt(pooled ? row?.billing_org_seats : row?.billing_seats, 1));
  const cap = sandboxAllowance(planById(plan), seats);
  if (pooled) {
    const period = row?.billing_org_sandbox_run_period ?? "";
    const used =
      period === thisPeriod ? Math.max(0, asInt(row?.billing_org_sandbox_runs_used, 0)) : 0;
    return { cap, used, period: period === thisPeriod ? period : "", orgId, seats };
  }
  const period = row?.sandbox_run_period ?? "";
  const used = period === thisPeriod ? Math.max(0, asInt(row?.sandbox_runs_used, 0)) : 0;
  return { cap, used, period: period === thisPeriod ? period : "", orgId: null, seats };
}

/** Load the payer's sandbox quota, joining the billing org when one is set. */
export async function loadSandboxQuota(
  query: Query,
  payer: string,
  plan: PlanId,
  thisPeriod = runPeriod(),
): Promise<SandboxQuota> {
  const rows = await query(
    `select us.sandbox_runs_used, us.sandbox_run_period, us.billing_seats, us.billing_org_id,
            o.seats as billing_org_seats,
            o.sandbox_runs_used as billing_org_sandbox_runs_used,
            o.sandbox_run_period as billing_org_sandbox_run_period
       from user_settings us
       left join billing_orgs o on o.id = us.billing_org_id
      where us.user_id = $1`,
    [payer],
  );
  return quotaFromRow(plan, rows[0], thisPeriod);
}

/**
 * Count one run against the right counter, refusing if the cap is already
 * spent. Returns false when a concurrent increment won the last slot.
 */
export async function consumeSandboxRun(
  query: Query,
  payer: string,
  quota: SandboxQuota,
  thisPeriod = runPeriod(),
): Promise<boolean> {
  if (quota.cap <= 0) return false;
  if (quota.orgId) {
    const updated = await query(
      `update billing_orgs
          set sandbox_runs_used = case
                when sandbox_run_period = $2 then sandbox_runs_used + 1
                else 1
              end,
              sandbox_run_period = $2,
              updated_at = now()
        where id = $1
          and (
            sandbox_run_period is distinct from $2
            or sandbox_runs_used < $3
          )
        returning id`,
      [quota.orgId, thisPeriod, quota.cap],
    );
    return updated.length > 0;
  }
  const updated = await query(
    `insert into user_settings (user_id, sandbox_runs_used, sandbox_run_period)
     values ($1, 1, $2)
     on conflict (user_id) do update set
       sandbox_runs_used = case
         when user_settings.sandbox_run_period = $2 then user_settings.sandbox_runs_used + 1
         else 1
       end,
       sandbox_run_period = $2,
       updated_at = now()
     where user_settings.sandbox_run_period is distinct from $2
        or user_settings.sandbox_runs_used < $3
     returning user_id`,
    [payer, thisPeriod, quota.cap],
  );
  return updated.length > 0;
}
