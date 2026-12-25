import { z } from "zod";
import { createServerFn, createServerOnlyFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { overLimit } from "@/lib/security/rate-limit";
import { isVisitorUserId, spendOwnerId } from "@/lib/auth/visitor";
import {
  DEFAULT_SESSION_CENTS,
  DEFAULT_SESSION_TURNS,
  MAX_SESSION_CENTS,
  MAX_SESSION_TURNS,
  MIN_SESSION_CENTS,
  MIN_SESSION_TURNS,
  estimateCents,
  quoteRuns,
  sessionSnapshot,
  type SessionSnapshot,
} from "./cost";
import {
  isModelSource,
  isProvider,
  planById,
  planChangeRefusal,
  providerShort,
  type ModelSource,
  type PlanId,
  type ProviderId,
} from "./plans";
import { quotaFromRow } from "@/lib/sandbox/quota";
import { readOrMakeSettings } from "./settings-row";
import {
  billingView,
  effectivePlan,
  recentCheckout,
  switchRefusal,
  type BillingRow,
  type BillingView,
} from "./subscription";
import type { ChangeQuote } from "./paddle.server";
import { cleanCustomModel, normalizeCustomBase, sameEndpoint } from "@/lib/agent/custom-endpoint";
import type { SecretsProtection } from "@/lib/security/secret-box";
import {
  checkoutInput,
  customEndpointInput,
  modelSourceInput,
  planInput,
  providerInput,
  providerKeyInput,
  sessionCapInput,
} from "@/lib/security/inputs";

export type KeyStatus = { set: boolean; last4: string | null };

/**
 * A custom endpoint's key that was saved but cannot be read back: the
 * server's secrets key changed since. Sending no key instead would make the
 * endpoint answer with a riddle ("No cookie auth credentials found").
 */
export function keyUnreadable(whose: string): string {
  return `Your ${whose} key can't be read anymore: the server's secrets key changed since you saved it. Enter the key again in Settings, on the Models tab.`;
}
export const CUSTOM_KEY_UNREADABLE = keyUnreadable("custom endpoint's");

/** Saved, but not readable back: a key that would otherwise be reported missing, or sent as nothing. */
function unreadableKey(
  stored: string | null,
  decrypt: (s: string | null) => string | null,
): boolean {
  return Boolean(stored) && decrypt(stored) === null;
}

export type AccountSnapshot = {
  plan: PlanId;
  hostedUsed: number;
  hostedTurns: number;
  remaining: number;
  modelSource: ModelSource;
  preferredProvider: ProviderId;
  keys: Record<ProviderId, KeyStatus>;
  byokSlots: number;
  keyCount: number;
  tab: boolean;
  tabCap: number;
  tabUsed: number;
  tabRemaining: number;
  backgroundJobs: number;
  acp: boolean;
  session: SessionSnapshot;
  custom: { base: string | null; model: string | null; keySet: boolean; last4: string | null };
  /** What protects the keys saved here: shown in Settings so the owner can see APERTURE_SECRETS_KEY took effect. */
  secrets: SecretsProtection;
  /** The paid subscription, if there is one: renews, cancels, or past due. */
  billing: BillingView | null;
  /** Whether paid plans can be bought on this deployment. */
  checkoutOpen: boolean;
  /** Server sandbox runs this UTC month, against the plan's allowance. */
  sandbox: { used: number; cap: number };
};

const PROVIDER_COLS: Record<
  ProviderId,
  "grok_key" | "openai_key" | "anthropic_key" | "gemini_key" | "deepseek_key"
> = {
  grok: "grok_key",
  openai: "openai_key",
  anthropic: "anthropic_key",
  gemini: "gemini_key",
  deepseek: "deepseek_key",
};

const KEY_COLS = ["grok_key", "openai_key", "anthropic_key", "gemini_key", "deepseek_key"] as const;
type KeyCol = (typeof KEY_COLS)[number];

async function writeKeyColumn(
  sql: { query: (text: string, params?: unknown[]) => Promise<unknown> },
  userId: string,
  col: KeyCol,
  value: string | null,
) {
  await sql.query(`update user_settings set ${col} = $1, updated_at = now() where user_id = $2`, [
    value,
    userId,
  ]);
}

function monthStamp() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

function dayStamp() {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function asBool(value: unknown, fallback = true): boolean {
  if (value === false || value === 0 || value === "0" || value === "f" || value === "false")
    return false;
  if (value === true || value === 1 || value === "1" || value === "t" || value === "true")
    return true;
  return fallback;
}

function asStartedAt(value: unknown): Date | string | null {
  return value instanceof Date || typeof value === "string" ? value : null;
}

function asInt(value: unknown, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

type SettingsRow = {
  plan: string;
  preferred_provider: string;
  model_source: string | null;
  grok_key: string | null;
  openai_key: string | null;
  anthropic_key: string | null;
  gemini_key: string | null;
  deepseek_key: string | null;
  custom_base: string | null;
  custom_model: string | null;
  custom_key: string | null;
  hosted_used: number;
  usage_month: string;
  session_cap_on: unknown;
  session_cap_turns: unknown;
  session_cap_cents: unknown;
  session_id: string | null;
  session_turns: unknown;
  session_cents: unknown;
  session_started_at: unknown;
  tab_used: unknown;
  tab_day: string | null;
  billing_customer_id: string | null;
  billing_subscription_id: string | null;
  billing_status: string | null;
  billing_period_end: Date | string | null;
  billing_cancel_at: Date | string | null;
  billing_past_due_since: Date | string | null;
  sandbox_runs_used: unknown;
  sandbox_run_period: string | null;
  billing_org_id: string | null;
  billing_org_seats: unknown;
  billing_org_sandbox_runs_used: unknown;
  billing_org_sandbox_run_period: string | null;
  billing_interval: string | null;
  billing_checkout_txn: string | null;
  billing_checkout_price: string | null;
  billing_checkout_at: Date | string | null;
};

/** The plan the row may use now: what it paid for, unless the subscription lapsed. */
function planOfRow(row: BillingRow) {
  return planById(effectivePlan(row));
}

// Marked as the server's, or `npm run dev` warns at length that the browser would load them.
const peek = createServerOnlyFn(() => import("@/lib/security/secrets.server"));
const reencrypt = createServerOnlyFn(() => import("@/lib/security/reencrypt.server"));
const paddle = createServerOnlyFn(() => import("./paddle.server"));
const publicDemo = createServerOnlyFn(() => import("@/lib/agent/public-demo.server"));

async function loadSettings(userId: string): Promise<SettingsRow> {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const month = monthStamp();
  const day = dayStamp();
  const read = () => sql<SettingsRow>`
    select us.plan, us.preferred_provider, us.model_source, us.grok_key, us.openai_key, us.anthropic_key, us.gemini_key, us.deepseek_key,
           us.custom_base, us.custom_model, us.custom_key,
           us.hosted_used, us.usage_month, us.session_cap_on, us.session_cap_turns, us.session_cap_cents,
           us.session_id, us.session_turns, us.session_cents, us.session_started_at, us.tab_used, us.tab_day,
           us.billing_customer_id, us.billing_subscription_id, us.billing_status, us.billing_period_end, us.billing_cancel_at,
           us.billing_past_due_since, us.sandbox_runs_used, us.sandbox_run_period, us.billing_org_id, us.billing_interval,
           us.billing_checkout_txn, us.billing_checkout_price, us.billing_checkout_at,
           o.seats as billing_org_seats,
           o.sandbox_runs_used as billing_org_sandbox_runs_used,
           o.sandbox_run_period as billing_org_sandbox_run_period
    from user_settings us
    left join billing_orgs o on o.id = us.billing_org_id
    where us.user_id = ${userId}
  `;
  const row = await readOrMakeSettings(sql, read, { userId, month, day });
  if (row.usage_month !== month) {
    await sql`
      update user_settings
      set hosted_used = 0, usage_month = ${month}, updated_at = now()
      where user_id = ${userId}
    `;
    row.hosted_used = 0;
    row.usage_month = month;
  }
  if (row.tab_day !== day) {
    await sql`
      update user_settings
      set tab_used = 0, tab_day = ${day}, updated_at = now()
      where user_id = ${userId}
    `;
    row.tab_used = 0;
    row.tab_day = day;
  }
  if (!row.model_source) {
    const preferred = row.preferred_provider;
    const inferred: ModelSource =
      isProvider(preferred) && row[PROVIDER_COLS[preferred]]
        ? preferred
        : row.grok_key
          ? "grok"
          : "hosted";
    row.model_source = inferred;
    await sql`update user_settings set model_source = ${inferred}, updated_at = now() where user_id = ${userId}`;
  }
  await migratePlaintextKeys(userId, row);
  return row;
}

/**
 * The account as its owner sees it: keys and model choice from the user's own
 * row, the plan and every usage counter from whoever pays. For a signed-in user
 * those are the same row. Anonymous visitors each keep their own keys but share
 * one pool (`spendOwnerId`), so clearing cookies never resets an allowance.
 */
async function loadAccount(userId: string): Promise<SettingsRow> {
  // Moves saved secrets under APERTURE_SECRETS_KEY once per instance, when it is set.
  (await reencrypt()).startSecretsSweep();
  const own = await loadSettings(userId);
  const payer = spendOwnerId(userId);
  if (payer === userId) return own;
  const pool = await loadSettings(payer);
  return {
    ...own,
    plan: pool.plan,
    hosted_used: pool.hosted_used,
    usage_month: pool.usage_month,
    session_cap_on: pool.session_cap_on,
    session_cap_turns: pool.session_cap_turns,
    session_cap_cents: pool.session_cap_cents,
    session_id: pool.session_id,
    session_turns: pool.session_turns,
    session_cents: pool.session_cents,
    session_started_at: pool.session_started_at,
    tab_used: pool.tab_used,
    tab_day: pool.tab_day,
    billing_customer_id: pool.billing_customer_id,
    billing_subscription_id: pool.billing_subscription_id,
    billing_status: pool.billing_status,
    billing_period_end: pool.billing_period_end,
    billing_cancel_at: pool.billing_cancel_at,
    billing_past_due_since: pool.billing_past_due_since,
    sandbox_runs_used: pool.sandbox_runs_used,
    sandbox_run_period: pool.sandbox_run_period,
    billing_org_id: pool.billing_org_id,
    billing_org_seats: pool.billing_org_seats,
    billing_org_sandbox_runs_used: pool.billing_org_sandbox_runs_used,
    billing_org_sandbox_run_period: pool.billing_org_sandbox_run_period,
    billing_interval: pool.billing_interval,
  };
}

async function migratePlaintextKeys(userId: string, row: SettingsRow) {
  const { encryptSecret, isEncryptedSecret } = await peek();
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  for (const col of KEY_COLS) {
    const value = row[col];
    if (!value || isEncryptedSecret(value)) continue;
    const wrapped = encryptSecret(value);
    row[col] = wrapped;
    await writeKeyColumn(sql, userId, col, wrapped);
  }
  if (row.custom_key && !isEncryptedSecret(row.custom_key)) {
    const wrapped = encryptSecret(row.custom_key);
    row.custom_key = wrapped;
    await sql.query(
      `update user_settings set custom_key = $1, updated_at = now() where user_id = $2`,
      [wrapped, userId],
    );
  }
}

function snapshot(
  row: SettingsRow,
  peekLast4: (stored: string | null) => string | null,
  secrets: SecretsProtection,
  checkoutOpen: boolean,
): AccountSnapshot {
  const plan = planOfRow(row);
  const keys: Record<ProviderId, KeyStatus> = {
    grok: { set: Boolean(row.grok_key), last4: peekLast4(row.grok_key) },
    openai: { set: Boolean(row.openai_key), last4: peekLast4(row.openai_key) },
    anthropic: { set: Boolean(row.anthropic_key), last4: peekLast4(row.anthropic_key) },
    gemini: { set: Boolean(row.gemini_key), last4: peekLast4(row.gemini_key) },
    deepseek: { set: Boolean(row.deepseek_key), last4: peekLast4(row.deepseek_key) },
  };
  const keyCount = Object.values(keys).filter((k) => k.set).length;
  const modelSource: ModelSource = isModelSource(row.model_source ?? "")
    ? (row.model_source as ModelSource)
    : "hosted";
  const preferred: ProviderId = isProvider(row.preferred_provider)
    ? row.preferred_provider
    : "grok";
  const capTurns = Math.min(
    MAX_SESSION_TURNS,
    Math.max(MIN_SESSION_TURNS, asInt(row.session_cap_turns, DEFAULT_SESSION_TURNS)),
  );
  const capCents = Math.min(
    MAX_SESSION_CENTS,
    Math.max(MIN_SESSION_CENTS, asInt(row.session_cap_cents, DEFAULT_SESSION_CENTS)),
  );
  const tabUsed = Math.max(0, asInt(row.tab_used, 0));
  return {
    plan: plan.id,
    hostedUsed: row.hosted_used,
    hostedTurns: plan.hostedTurns,
    remaining: Math.max(0, plan.hostedTurns - row.hosted_used),
    modelSource,
    preferredProvider: preferred,
    keys,
    byokSlots: plan.byokSlots,
    keyCount,
    tab: plan.tab,
    tabCap: plan.tabDaily,
    tabUsed,
    tabRemaining: Math.max(0, plan.tabDaily - tabUsed),
    backgroundJobs: plan.backgroundJobs,
    acp: plan.acp,
    session: sessionSnapshot({
      on: asBool(row.session_cap_on, true),
      capTurns,
      capCents,
      turns: asInt(row.session_turns, 0),
      cents: asInt(row.session_cents, 0),
      startedAt: asStartedAt(row.session_started_at),
    }),
    custom: {
      base: row.custom_base,
      model: row.custom_model,
      keySet: Boolean(row.custom_key),
      last4: peekLast4(row.custom_key),
    },
    secrets,
    billing: billingView(row),
    checkoutOpen,
    sandbox: (() => {
      const quota = quotaFromRow(plan.id, row);
      return { used: quota.used, cap: quota.cap };
    })(),
  };
}

async function snapshotOf(row: SettingsRow): Promise<AccountSnapshot> {
  const { peekLast4, protectionOf } = await peek();
  const { checkoutOpen } = await paddle();
  return snapshot(
    row,
    peekLast4,
    protectionOf([...KEY_COLS.map((col) => row[col]), row.custom_key]),
    checkoutOpen(),
  );
}

async function applyModelSource(userId: string, source: ModelSource): Promise<AccountSnapshot> {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  await loadSettings(userId);
  if (source === "custom" || source === "local") {
    await sql`
      update user_settings
      set model_source = ${source}, updated_at = now()
      where user_id = ${userId}
    `;
    return snapshotOf(await loadAccount(userId));
  }
  const preferred: ProviderId = source === "hosted" ? "grok" : source;
  await sql`
    update user_settings
    set model_source = ${source}, preferred_provider = ${preferred}, updated_at = now()
    where user_id = ${userId}
  `;
  return snapshotOf(await loadAccount(userId));
}

export const getAccount = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<AccountSnapshot> => {
    return snapshotOf(await loadAccount(context.userId));
  });

export const setPlan = createServerFn({ method: "POST" })
  .validator(planInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data: plan }): Promise<AccountSnapshot> => {
    if (plan !== "hobby" && plan !== "pro" && plan !== "team") {
      throw new Error("Unknown plan");
    }
    const signInOff =
      process.env.VITE_AUTH_ENABLED?.trim() === "false" || isVisitorUserId(context.userId);
    const refusal = planChangeRefusal(planById(plan), signInOff);
    if (refusal) throw new Error(refusal);
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const payer = spendOwnerId(context.userId);
    const current = await loadSettings(payer);
    // Dropping to Hobby here would leave Paddle charging for a plan the account no longer has.
    if (effectivePlan(current) !== "hobby" && current.billing_subscription_id) {
      throw new Error(
        "Cancel the subscription in Settings → Plan → Manage billing. It ends with the period you paid for.",
      );
    }
    await sql`
      update user_settings
      set plan = ${plan}, updated_at = now()
      where user_id = ${payer}
    `;
    return snapshotOf(await loadAccount(context.userId));
  });

/** Whether paid plans can be bought here. Public: the pricing page asks before sign-in. */
export const billingOpen = createServerFn({ method: "GET" }).handler(async (): Promise<boolean> => {
  if (process.env.VITE_AUTH_ENABLED?.trim() === "false") return false;
  const { checkoutOpen } = await import("./paddle.server");
  return checkoutOpen();
});

/**
 * What the checkout page needs to load Paddle.js: the client-side token, which
 * Paddle makes to be public, and which environment it belongs to. Never the API key.
 */
export const paddleClient = createServerFn({ method: "GET" }).handler(
  async (): Promise<{ token: string; environment: "sandbox" | "production" } | null> => {
    const { paddleConfig } = await import("./paddle.server");
    const config = paddleConfig();
    return config ? { token: config.clientToken, environment: config.environment } : null;
  },
);

/**
 * A Paddle checkout for a paid plan. The plan changes only when Paddle's
 * webhook confirms the payment, never on the way back from checkout.
 */
export const startCheckout = createServerFn({ method: "POST" })
  .validator(checkoutInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ url: string }> => {
    const busy = await overLimit("billing", context.userId);
    if (busy) throw new Error(busy);
    const signInOff =
      process.env.VITE_AUTH_ENABLED?.trim() === "false" || isVisitorUserId(context.userId);
    if (signInOff) throw new Error("Paid plans need an account. Sign in first.");
    const {
      checkoutOpen,
      ownedCheckoutState,
      cancelOwnedCheckout,
      createCheckout,
      paddleConfig,
      checkFoundingCatalog,
      checkFoundingTransaction,
    } = await import("./paddle.server");
    const config = paddleConfig();
    if (!config || !checkoutOpen())
      throw new Error("Paid plans are not available on this deployment yet.");
    const { withBillingOperation } = await import("./operation-lock");
    const { checkoutDecision } = await import("./checkout-guard");
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const userId = context.userId;
    return withBillingOperation(sql, userId, "checkout", async (operation) => {
      const row = await loadSettings(userId);
      // A lapsed local plan is not proof that the provider stopped charging.
      if (row.billing_subscription_id && row.billing_status !== "canceled") {
        throw new Error(
          "This account already has a subscription. Manage it in Settings → Plan before buying again.",
        );
      }
      const price = config.prices[data.plan][data.period];
      const {
        foundingOffer,
        reserveFounding,
        attachFounding,
        releaseCanceledFounding,
        hasFoundingCheckout,
      } = await import("./founding");
      const offer = foundingOffer(data.plan, data.period, price);
      const claim = { userId, plan: data.plan, operationId: operation.id };
      if (offer) await checkFoundingCatalog(config, offer);
      if (row.billing_checkout_txn) {
        const state = await ownedCheckoutState(config, row.billing_checkout_txn, userId);
        const recent = recentCheckout(row);
        const verdict = checkoutDecision(
          state,
          offer
            ? await hasFoundingCheckout(sql, userId, data.plan, row.billing_checkout_txn)
            : recent?.price === price,
          row.billing_status === "canceled" ? row.billing_subscription_id : null,
        );
        if (verdict === "reuse" && state.url) {
          if (offer) {
            await checkFoundingTransaction(config, row.billing_checkout_txn, userId, offer);
            const { refreshFoundingHold } = await import("./founding-recovery");
            await refreshFoundingHold(sql, userId, row.billing_checkout_txn, operation.id);
          }
          return { url: state.url };
        }
        if (verdict === "wait")
          throw new Error(
            "Your previous checkout has not settled. Check Settings → Plan or contact support before paying again.",
          );
        if (verdict === "cancel")
          await cancelOwnedCheckout(config, row.billing_checkout_txn, userId);
        if (verdict === "cancel" || state.status === "canceled")
          await releaseCanceledFounding(sql, userId, row.billing_checkout_txn);
      }
      if (offer) await reserveFounding(sql, claim);
      operation.uncertain();
      const checkout = await createCheckout(config, {
        userId,
        plan: data.plan,
        period: data.period,
        customerId: row.billing_customer_id,
        operationId: operation.id,
        offer,
      });
      if (!checkout.id)
        throw new Error(
          "The payment provider did not confirm a transaction ID. Contact support before paying again.",
        );
      if (offer) {
        await attachFounding(sql, claim, checkout.id);
        await checkFoundingTransaction(config, checkout.id, userId, offer);
      }
      const recorded = await sql<{ user_id: string }>`
        update user_settings
        set billing_checkout_txn = ${checkout.id}, billing_checkout_price = ${price}, billing_checkout_at = now(),
            updated_at = now()
        where user_id = ${userId} and billing_operation_id = ${operation.id}
        returning user_id
      `;
      if (!recorded.length)
        throw new Error("Could not record checkout. Contact support before paying again.");
      operation.resolved();
      return { url: checkout.url };
    });
  });

/** The subscription a plan change applies to, or why there is none to change. */
async function changeTarget(
  userId: string,
  target: { plan: "pro" | "team"; period: "monthly" | "yearly" },
) {
  const busy = await overLimit("billing", userId);
  if (busy) throw new Error(busy);
  const { planChangeOpen, paddleConfig } = await import("./paddle.server");
  const config = paddleConfig();
  if (!config || !planChangeOpen())
    throw new Error("Paid plans are not available on this deployment.");
  const row = await loadSettings(userId);
  const refusal = switchRefusal(row, target);
  if (refusal) throw new Error(refusal);
  return { config, subscriptionId: row.billing_subscription_id! };
}

/**
 * What switching plan or period costs now: Paddle's own preview, charged or
 * credited for the rest of the period. Nothing changes.
 */
export const previewPlanChange = createServerFn({ method: "POST" })
  .validator(checkoutInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<ChangeQuote> => {
    const { config, subscriptionId } = await changeTarget(context.userId, data);
    const { previewChange } = await import("./paddle.server");
    return previewChange(config, subscriptionId, data.plan, data.period);
  });

/**
 * Switches the subscription to another plan or period, prorated now. The plan
 * changes on this account when Paddle's webhook confirms it, as with a checkout.
 */
export const changePlan = createServerFn({ method: "POST" })
  .validator(checkoutInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true }> => {
    const { withBillingOperation } = await import("./operation-lock");
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    return withBillingOperation<{ ok: true }>(sql, context.userId, "change", async (operation) => {
      const { config, subscriptionId } = await changeTarget(context.userId, data);
      const { changeSubscription, assertOwnedPlanChange } = await import("./paddle.server");
      await assertOwnedPlanChange(config, subscriptionId, context.userId, data.plan, data.period);
      operation.uncertain();
      await changeSubscription(config, subscriptionId, data.plan, data.period);
      operation.resolved();
      return { ok: true };
    });
  });

/** Paddle's billing page for this account's subscription: payment method, invoices, cancel. */
export const manageBilling = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ url: string; cancel: string | null }> => {
    const busy = await overLimit("billing", context.userId);
    if (busy) throw new Error(busy);
    const { paddleConfig, portalLinks } = await import("./paddle.server");
    const config = paddleConfig();
    const row = await loadSettings(context.userId);
    if (!config || !row.billing_customer_id)
      throw new Error("This account has no subscription to manage.");
    const links = await portalLinks(config, row.billing_customer_id, row.billing_subscription_id);
    return { url: links.overview, cancel: links.cancel };
  });

export const saveProviderKey = createServerFn({ method: "POST" })
  .validator(providerKeyInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<AccountSnapshot> => {
    if (!isProvider(data.provider)) throw new Error("Unknown provider");
    const trimmed = data.key.trim();
    // An empty key removes the saved one, and nobody is made to wait for that.
    const busy = trimmed && (await overLimit("settings", context.userId));
    if (busy) throw new Error(busy);
    const { encryptSecret, validateProviderKey } = await peek();
    const row = await loadAccount(context.userId);
    const plan = planOfRow(row);
    const col = PROVIDER_COLS[data.provider];
    const currentlySet = Boolean(row[col]);
    const keyCount = KEY_COLS.filter((c) => row[c]).length;
    if (trimmed && !currentlySet && keyCount >= plan.byokSlots) {
      throw new Error(
        `Your ${plan.name} plan allows ${plan.byokSlots} key${plan.byokSlots === 1 ? "" : "s"}. Remove one to add another.`,
      );
    }
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const value =
      trimmed.length === 0 ? null : encryptSecret(validateProviderKey(data.provider, trimmed));
    await writeKeyColumn(sql, context.userId, col, value);
    return snapshotOf(await loadAccount(context.userId));
  });

export const setModelSource = createServerFn({ method: "POST" })
  .validator(modelSourceInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data: source }): Promise<AccountSnapshot> => {
    if (!isModelSource(source)) throw new Error("Unknown model");
    return applyModelSource(context.userId, source);
  });

export const saveCustomEndpoint = createServerFn({ method: "POST" })
  .validator(customEndpointInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<AccountSnapshot> => {
    const busy = await overLimit("settings", context.userId);
    if (busy) throw new Error(busy);
    const { assertFetchableBase } = await import("@/lib/agent/custom-endpoint.server");
    const base = await assertFetchableBase(data.base);
    const model = cleanCustomModel(data.model);
    if (!model) throw new Error("Model id looks wrong. Use llama3.1 or openrouter/free.");
    const typed = (data.key ?? "").trim();
    if (typed && (typed.length > 300 || /\s/.test(typed)))
      throw new Error("That key does not look right.");
    const { encryptSecret } = await peek();
    const row = await loadSettings(context.userId);
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const kept = sameEndpoint(row.custom_base, base) ? row.custom_key : null;
    const key = data.clearKey ? null : typed ? encryptSecret(typed) : kept;
    await sql`
      update user_settings
      set custom_base = ${base}, custom_model = ${model}, custom_key = ${key},
          model_source = 'custom', updated_at = now()
      where user_id = ${context.userId}
    `;
    return snapshotOf(await loadAccount(context.userId));
  });

export const setPreferredProvider = createServerFn({ method: "POST" })
  .validator(providerInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data: provider }): Promise<AccountSnapshot> => {
    if (!isProvider(provider)) throw new Error("Unknown provider");
    return applyModelSource(context.userId, provider);
  });

export const setSessionCap = createServerFn({ method: "POST" })
  .validator(sessionCapInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<AccountSnapshot> => {
    const turns = Math.min(
      MAX_SESSION_TURNS,
      Math.max(MIN_SESSION_TURNS, Math.trunc(data.turns) || DEFAULT_SESSION_TURNS),
    );
    const cents = Math.min(
      MAX_SESSION_CENTS,
      Math.max(MIN_SESSION_CENTS, Math.trunc(data.cents) || DEFAULT_SESSION_CENTS),
    );
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const payer = spendOwnerId(context.userId);
    await loadSettings(payer);
    await sql`
      update user_settings
      set session_cap_on = ${data.on}, session_cap_turns = ${turns}, session_cap_cents = ${cents}, updated_at = now()
      where user_id = ${payer}
    `;
    return snapshotOf(await loadAccount(context.userId));
  });

export const resetSession = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<AccountSnapshot> => {
    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const payer = spendOwnerId(context.userId);
    await loadSettings(payer);
    // Cleared, not restarted: the next send starts the session, so its 24 hours begin then.
    await sql`
      update user_settings
      set session_id = null, session_turns = 0, session_cents = 0, session_started_at = null, updated_at = now()
      where user_id = ${payer}
    `;
    return snapshotOf(await loadAccount(context.userId));
  });

export const LOCAL_RUNS_IN_BROWSER =
  "Your local model runs from your browser tab, so it cannot take this run. Pick another model for it.";

export type ResolvedModel =
  | {
      ok: true;
      provider: ProviderId | "replay" | "custom";
      apiKey: string;
      hosted: boolean;
      source: ModelSource;
      cents: number;
      base?: string;
      model?: string;
    }
  | { ok: false; error: string };

/**
 * On the public demo, a signed-in person with their own key or endpoint for the
 * model they ask for gets that model; everyone else gets the recordings.
 *
 * `replay: false` is for what a recording cannot answer (Aperture Bot's chat,
 * about a real repository): it always uses the person's own key or endpoint.
 */
export async function resolveModel(
  userId: string,
  requested?: ModelSource | null,
  /**
   * `counted`: this very run is already in the session's total, from the server that started it.
   * `owed`: cents the same request has spent that are not in it yet.
   */
  options: { replay?: boolean; counted?: boolean; owed?: number } = {},
): Promise<ResolvedModel> {
  // A replay deployment answers every Composer run from recordings: no key,
  // no quota and no cost, and the UI labels it so nobody mistakes it for a model.
  const { answerMode } = await publicDemo();
  const { answersFromReplay, isSignedInUserId } = await import("@/lib/agent/own-model");
  const mode = options.replay === false ? "model" : await answerMode();
  const asked = requested && isModelSource(requested) ? requested : null;
  const recorded: ResolvedModel = {
    ok: true,
    provider: "replay",
    apiKey: "",
    hosted: false,
    source: asked ?? "hosted",
    cents: 0,
  };
  if (mode === "replay" || (mode === "demo" && !isSignedInUserId(userId))) return recorded;
  const { decryptSecret } = await peek();
  const row = await loadAccount(userId);
  const account = await snapshotOf(row);
  const source: ModelSource = asked ?? account.modelSource;
  if (answersFromReplay(mode, account, source)) return recorded;
  /** What the session must still have room for. */
  const due = (cents: number) => (options.counted ? 0 : cents) + (options.owed ?? 0);

  if (source === "hosted") {
    const own = decryptSecret(row.grok_key);
    if (unreadableKey(row.grok_key, decryptSecret))
      return { ok: false, error: keyUnreadable("Grok") };
    if (!own) {
      return {
        ok: false,
        error: "Add your Grok key in Settings. This app does not use a shared key.",
      };
    }
    const cents = estimateCents("grok");
    const cap = sessionBlock(account, false, due(cents));
    if (cap) return { ok: false, error: cap };
    return { ok: true, provider: "grok", apiKey: own, hosted: false, source: "hosted", cents };
  }

  if (source === "local") {
    // The browser runs these turns itself. A request that reaches the server with it
    // (a background job, a crew worker) has no way to call the person's machine.
    return { ok: false, error: LOCAL_RUNS_IN_BROWSER };
  }

  if (source === "custom") {
    const base = normalizeCustomBase(row.custom_base ?? "");
    const model = cleanCustomModel(row.custom_model ?? "");
    if (!base || !model) {
      return { ok: false, error: "Set an Ollama, LM Studio, or OpenRouter endpoint in Settings." };
    }
    if (unreadableKey(row.custom_key, decryptSecret))
      return { ok: false, error: CUSTOM_KEY_UNREADABLE };
    return {
      ok: true,
      provider: "custom",
      apiKey: decryptSecret(row.custom_key) ?? "",
      hosted: false,
      source: "custom",
      cents: 0,
      base,
      model,
    };
  }

  const own = decryptSecret(row[PROVIDER_COLS[source]]);
  if (unreadableKey(row[PROVIDER_COLS[source]], decryptSecret)) {
    return { ok: false, error: keyUnreadable(providerShort(source)) };
  }
  if (!own) {
    return {
      ok: false,
      error: `No ${providerShort(source)} key on this account. Add one in Settings — we never silently switch models.`,
    };
  }
  const cents = estimateCents(source);
  const cap = sessionBlock(account, false, due(cents));
  if (cap) return { ok: false, error: cap };
  return { ok: true, provider: source, apiKey: own, hosted: false, source, cents };
}

export async function resolveTabModel(userId: string): Promise<ResolvedModel> {
  const { answerMode } = await publicDemo();
  const { answersFromReplay, isSignedInUserId } = await import("@/lib/agent/own-model");
  const mode = await answerMode();
  if (mode === "replay") {
    return { ok: false, error: "Tab is off on this deployment. Replay does not call a provider." };
  }
  const demoOff = "Tab is off in the recorded demo. Sign in and add your own model key to use it.";
  if (mode === "demo" && !isSignedInUserId(userId)) return { ok: false, error: demoOff };
  const { decryptSecret } = await peek();
  const row = await loadAccount(userId);
  const account = await snapshotOf(row);
  if (answersFromReplay(mode, account)) return { ok: false, error: demoOff };
  if (!account.tab) {
    return { ok: false, error: "Tab ghost-text is not on this plan." };
  }
  const source = account.modelSource;
  if (source === "custom" && row.custom_base && row.custom_model) {
    const base = normalizeCustomBase(row.custom_base);
    const model = cleanCustomModel(row.custom_model);
    if (base && model) {
      if (unreadableKey(row.custom_key, decryptSecret))
        return { ok: false, error: CUSTOM_KEY_UNREADABLE };
      return {
        ok: true,
        provider: "custom",
        apiKey: decryptSecret(row.custom_key) ?? "",
        hosted: false,
        source,
        cents: 0,
        base,
        model,
      };
    }
  }
  if (source !== "hosted" && source !== "custom" && source !== "local") {
    const own = decryptSecret(row[PROVIDER_COLS[source]]);
    if (own) {
      return { ok: true, provider: source, apiKey: own, hosted: false, source, cents: 0 };
    }
  }
  const own = decryptSecret(row.grok_key);
  if (!own) {
    return { ok: false, error: "Add your Grok key in Settings. Tab does not use a shared key." };
  }
  return { ok: true, provider: "grok", apiKey: own, hosted: false, source: "hosted", cents: 0 };
}

function sessionBlock(account: AccountSnapshot, hosted: boolean, cents: number): string | null {
  const session = account.session;
  if (!session.on) return null;
  if (hosted && session.turns >= session.capTurns) {
    return `Session cap reached (${session.capTurns} hosted turns). Raise it or reset it in Settings → Limits.`;
  }
  if (!hosted && session.cents + cents > session.capCents) {
    return `Session cap reached (${formatCap(session.capCents)} on your keys). Raise it or reset it in Settings → Limits.`;
  }
  void cents;
  return null;
}

function formatCap(cents: number) {
  return `$${(cents / 100).toFixed(2)}`;
}

export async function consumeHostedTurn(userId: string) {
  const payer = spendOwnerId(userId);
  const row = await loadSettings(payer);
  const plan = planOfRow(row);
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  await sql`
    update user_settings
    set hosted_used = hosted_used + 1, updated_at = now()
    where user_id = ${payer} and hosted_used < ${plan.hostedTurns}
  `;
}

export async function recordTabUse(userId: string, hosted: boolean) {
  if (!hosted) return;
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const payer = spendOwnerId(userId);
  const row = await loadSettings(payer);
  const plan = planOfRow(row);
  if (plan.tabDaily <= 0) return;
  await sql`
    update user_settings
    set tab_used = tab_used + 1, updated_at = now()
    where user_id = ${payer} and tab_used < ${plan.tabDaily}
  `;
}

export async function canAffordRuns(
  userId: string,
  source: ModelSource | null | undefined,
  n: number,
): Promise<boolean> {
  const account = await snapshotOf(await loadAccount(userId));
  return !quoteRuns(account, source ?? account.modelSource, n).blocked;
}

export async function recordAgentRun(userId: string, hosted: boolean, cents: number) {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const payer = spendOwnerId(userId);
  await loadSettings(payer);
  // A missing or expired session (24 hours, as SESSION_MS) starts over before this send counts.
  // One statement, so two sends at once start it only once and neither is lost.
  await sql`
    update user_settings
    set session_id = ${crypto.randomUUID()}, session_started_at = now(), session_turns = 0, session_cents = 0,
        updated_at = now()
    where user_id = ${payer}
      and (session_id is null or session_started_at is null or session_started_at < now() - interval '24 hours')
  `;
  if (hosted) {
    await consumeHostedTurn(userId);
    await sql`
      update user_settings
      set session_turns = session_turns + 1, updated_at = now()
      where user_id = ${payer}
    `;
    return;
  }
  const add = Math.max(0, Math.trunc(cents) || 0);
  await sql`
    update user_settings
    set session_cents = session_cents + ${add}, session_turns = session_turns + 1, updated_at = now()
    where user_id = ${payer}
  `;
}

async function inventory(owner: string | null) {
  const { checkoutOpen } = await import("./paddle.server");
  if (!checkoutOpen() || process.env.VITE_AUTH_ENABLED?.trim() === "false") return null;
  const { getSql } = await import("@/lib/db");
  const { foundingInventory } = await import("./founding");
  return foundingInventory(await getSql(), owner);
}

export const publicFounding = createServerFn({ method: "GET" }).handler(async () =>
  inventory(null),
);
export const myFounding = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    if (isVisitorUserId(context.userId)) return null;
    return inventory(context.userId);
  });

export const cancelFounding = createServerFn({ method: "POST" })
  .validator(z.object({ txn: z.string().min(1).max(128) }))
  .middleware([authMiddleware])
  .handler(async ({ context, data }) => {
    const userId = context.userId;
    if (isVisitorUserId(userId) || process.env.VITE_AUTH_ENABLED?.trim() === "false")
      throw new Error("Sign in first.");
    const busy = await overLimit("billing", userId);
    if (busy) throw new Error(busy);
    const { paddleConfig, cancelOwnedCheckout } = await import("./paddle.server");
    const config = paddleConfig();
    if (!config) throw new Error("Billing is unavailable.");
    const { getSql } = await import("@/lib/db");
    const { withBillingOperation } = await import("./operation-lock");
    const { abandonFounding } = await import("./founding");
    const sql = await getSql();
    await withBillingOperation(sql, userId, "checkout", async () => {
      await abandonFounding(sql, userId, data.txn, () =>
        cancelOwnedCheckout(config, data.txn, userId),
      );
    });
    return { ok: true };
  });
