/**
 * Server-side Polar checkout and customer portal session helpers.
 *
 * A checkout fails closed unless hosted commercial sales are explicitly enabled
 * for Polar (including APERTURE_POLAR_LIVE_APPROVED=1 for Polar production). The
 * portal needs only the Polar settings: turning sales off must not keep someone
 * who already pays from cancelling. Legacy Paddle stays inactive and untouched.
 */
import { z } from "zod";
import { ANONYMOUS_POOL_ID, isVisitorUserId } from "../auth/visitor.ts";
import type { Sql } from "../db.ts";
import { isRuntimeDatabaseUnavailable } from "../runtime-database.ts";
import { teamCheckoutSeats, validTeamQuote } from "./team-checkout.server.ts";
import { publicCheckoutUrl } from "./checkout-urls.ts";
import { activeBillingProvider, commercialSalesEnabled, deploymentMode } from "./entitlements.ts";
import {
  polarApiBase,
  polarBillingConfig,
  polarOrigin,
  type PolarBillingConfig,
  type PolarEnvironment,
} from "./polar-webhook.ts";
import type { PaidPlan } from "./subscription.ts";

const POLAR_API_TIMEOUT_MS = 15_000;
const SAFE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
/** Settings waits there for Polar's confirmation, which is what changes the plan. */
const AFTER_PAYING = "/settings?tab=plan&checkout=done";
/**
 * Polar keeps a payment under the customer it knows by email address. When that is not this
 * account's own customer record, its page could show someone else's invoices, so it is not opened.
 */
const OTHER_CUSTOMER =
  "Polar keeps this subscription under the email address you paid with. To manage or cancel it, open the link in Polar's receipt.";

export type PolarCheckoutErrorCode =
  | "billing_unavailable"
  | "auth_required"
  | "account_deleted"
  | "account_not_found"
  | "already_subscribed"
  | "invalid_plan"
  | "invalid_return_url"
  | "no_customer"
  | "other_customer"
  | "provider_error"
  | "rate_limited";

export type PolarCheckoutResult =
  | {
      ok: true;
      environment: PolarEnvironment;
      checkoutId: string;
      url: string;
      expiresAt: string;
      plan: PaidPlan;
    }
  | {
      ok: false;
      code: PolarCheckoutErrorCode;
      error: string;
    };

export type PolarPortalResult =
  | {
      ok: true;
      environment: PolarEnvironment;
      url: string;
    }
  | {
      ok: false;
      code: PolarCheckoutErrorCode;
      error: string;
    };

export type PolarCheckoutDeps = {
  env?: Record<string, string | undefined>;
  sql?: Sql;
  fetch?: typeof fetch;
  now?: () => number;
};

type AccountBillingRow = {
  user_id: string;
  billing_customer_id: string | null;
  billing_subscription_id: string | null;
  billing_status: string | null;
  billing_operation_kind: string | null;
};

const polarIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]+$/);

const polarCheckoutResponseSchema = z.object({
  id: polarIdSchema,
  url: z.string().url(),
  status: z.string().min(1),
  expires_at: z.string().datetime({ offset: true }),
  external_customer_id: z.string().trim().min(1),
  product_id: polarIdSchema.optional(),
  products: z.array(z.object({ id: polarIdSchema })).optional(),
});

const polarPortalResponseSchema = z.object({
  customer: z.object({
    id: polarIdSchema,
    external_id: z.string().trim().min(1),
  }),
  customer_portal_url: z.string().url(),
});

type PolarConfigResult =
  | { ok: true; config: PolarBillingConfig }
  | { ok: false; code: "billing_unavailable" | "auth_required"; error: string };

/**
 * Resolve Polar billing configuration only when hosted commercial sales are
 * explicitly enabled and valid. Always fails closed otherwise.
 */
export function resolvePolarSalesConfig(
  env: Record<string, string | undefined>,
  forSale?: boolean,
): PolarConfigResult {
  const billing = resolvePolarSubscriberConfig(env);
  if (!billing.ok) return billing;
  if (!commercialSalesEnabled(env, forSale)) {
    return {
      ok: false,
      code: "billing_unavailable",
      error: "Paid plans are not available on this deployment yet.",
    };
  }
  return billing;
}

/**
 * The settings for a subscription that exists: its billing page, and asking Polar about it. They
 * do not depend on the switches that open sales.
 */
export function resolvePolarSubscriberConfig(
  env: Record<string, string | undefined>,
): PolarConfigResult {
  const config =
    deploymentMode(env) === "hosted" && activeBillingProvider(env) === "polar"
      ? polarBillingConfig(env)
      : null;
  if (!config) {
    return {
      ok: false,
      code: "billing_unavailable",
      error: "Paid plans are not available on this deployment yet.",
    };
  }
  if (env.VITE_AUTH_ENABLED?.trim() === "false") {
    return {
      ok: false,
      code: "auth_required",
      error: "Paid plans need an account. Sign in first.",
    };
  }
  return { ok: true, config };
}

function validateCanonicalUserId(
  userId: string,
): { ok: true; userId: string } | { ok: false; code: "auth_required"; error: string } {
  const trimmed = userId.trim();
  if (
    !trimmed ||
    trimmed === ANONYMOUS_POOL_ID ||
    isVisitorUserId(trimmed) ||
    !SAFE_ID_PATTERN.test(trimmed)
  ) {
    return {
      ok: false,
      code: "auth_required",
      error: "Paid plans need an account. Sign in first.",
    };
  }
  return { ok: true, userId: trimmed };
}

/** Compare the displayed account with the authenticated identity; never take ownership from a client. */
export function requireSameBillingAccount(userId: string, expectedUserId: string) {
  const owner = validateCanonicalUserId(userId);
  if (!owner.ok) return owner;
  if (expectedUserId !== owner.userId) {
    return {
      ok: false,
      code: "auth_required",
      error: "Your account has changed. Open billing again before continuing.",
    } as const;
  }
  return owner;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function allowedAppOrigin(env: Record<string, string | undefined>): string | null {
  const raw = env.APERTURE_SITE_URL?.trim() || env.BETTER_AUTH_URL?.trim();
  const safe = publicCheckoutUrl(raw);
  if (!safe) return null;
  const parsed = new URL(safe);
  if (parsed.username || parsed.password) return null;
  return parsed.origin;
}

/**
 * Validate an optional success or return URL against this deployment's HTTPS
 * origin. Rejects non-HTTPS schemes, credentialed URLs, protocol-relative
 * paths, and cross-origin targets.
 */
export function validatePolarReturnUrl(
  rawUrl: string | undefined,
  env: Record<string, string | undefined>,
):
  { ok: true; url: string | undefined } | { ok: false; code: "invalid_return_url"; error: string } {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return { ok: true, url: undefined };

  const origin = allowedAppOrigin(env);
  if (!origin) {
    return {
      ok: false,
      code: "invalid_return_url",
      error: "Return URL cannot be verified on this deployment.",
    };
  }

  if (trimmed.startsWith("/")) {
    if (trimmed.startsWith("//") || trimmed.includes("\\") || hasControlChar(trimmed)) {
      return {
        ok: false,
        code: "invalid_return_url",
        error: "Return URL must be an HTTPS URL on this Aperture deployment.",
      };
    }
    try {
      const resolved = new URL(trimmed, origin);
      if (
        resolved.protocol !== "https:" ||
        resolved.origin !== origin ||
        resolved.username ||
        resolved.password
      ) {
        return {
          ok: false,
          code: "invalid_return_url",
          error: "Return URL must be an HTTPS URL on this Aperture deployment.",
        };
      }
      return { ok: true, url: resolved.href };
    } catch {
      return {
        ok: false,
        code: "invalid_return_url",
        error: "Return URL must be an HTTPS URL on this Aperture deployment.",
      };
    }
  }

  const safe = publicCheckoutUrl(trimmed);
  if (!safe) {
    return {
      ok: false,
      code: "invalid_return_url",
      error: "Return URL must be an HTTPS URL on this Aperture deployment.",
    };
  }
  const parsed = new URL(safe);
  if (parsed.username || parsed.password || parsed.origin !== origin) {
    return {
      ok: false,
      code: "invalid_return_url",
      error: "Return URL must be an HTTPS URL on this Aperture deployment.",
    };
  }
  return { ok: true, url: parsed.href };
}

function validatePolarHostedUrl(rawUrl: string, environment: PolarEnvironment): string | null {
  const safe = publicCheckoutUrl(rawUrl);
  if (!safe) return null;
  const parsed = new URL(safe);
  if (parsed.origin !== polarOrigin(environment) || parsed.username || parsed.password) {
    return null;
  }
  return parsed.href;
}

async function loadAccountForPolarBilling(
  sql: Sql,
  userId: string,
): Promise<
  | { ok: true; row: AccountBillingRow }
  | { ok: false; code: "account_deleted" | "account_not_found"; error: string }
> {
  const [fence] = await sql<{ deleted: boolean }>`
    select aperture_account_deleted(${userId}) as deleted
  `;
  if (fence?.deleted) {
    return {
      ok: false,
      code: "account_deleted",
      error: "This account has been deleted.",
    };
  }

  const rows = await sql<AccountBillingRow>`
    select user_id, billing_customer_id, billing_subscription_id, billing_status, billing_operation_kind
    from user_settings
    where user_id = ${userId}
  `;
  const row = rows[0];
  if (!row) {
    const [gone] = await sql<{ deleted: boolean }>`
      select aperture_account_deleted(${userId}) as deleted
    `;
    if (gone?.deleted) {
      return {
        ok: false,
        code: "account_deleted",
        error: "This account has been deleted.",
      };
    }
    return {
      ok: false,
      code: "account_not_found",
      error: "Account not found.",
    };
  }

  if (row.billing_operation_kind === "delete") {
    return {
      ok: false,
      code: "account_deleted",
      error: "Account deletion is in progress.",
    };
  }

  return { ok: true, row };
}

async function postPolarJson(
  config: PolarBillingConfig,
  path: "checkouts/" | "customer-sessions/",
  payload: Record<string, unknown>,
  send: typeof fetch,
): Promise<{ ok: true; body: unknown } | { ok: false; status?: number }> {
  const base = polarApiBase(config.environment);
  const endpoint = new URL(path, base);
  if (endpoint.origin !== new URL(base).origin) {
    return { ok: false };
  }

  try {
    const response = await send(endpoint.href, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(POLAR_API_TIMEOUT_MS),
      headers: {
        Authorization: `Bearer ${config.accessToken}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) return { ok: false, status: response.status };
    const body: unknown = await response.json();
    return { ok: true, body };
  } catch {
    return { ok: false };
  }
}

type CheckoutInput = {
  userId: string;
  plan: PaidPlan;
  successUrl?: string;
  returnUrl?: string;
};

/** The authenticated entry point. No provider reads while sales are closed or the UI is stale. */
export async function initiatePolarCheckout(
  input: CheckoutInput & { expectedUserId: string },
  ports: {
    rateLimit: (userId: string) => Promise<string | null | undefined>;
    refresh: (userId: string) => Promise<unknown>;
  },
  deps: PolarCheckoutDeps = {},
): Promise<PolarCheckoutResult> {
  const env = deps.env ?? process.env;
  const sales = resolvePolarSalesConfig(env);
  if (!sales.ok) return sales;
  const owner = requireSameBillingAccount(input.userId, input.expectedUserId);
  if (!owner.ok) return owner;
  if (input.plan !== "pro" && input.plan !== "team") {
    return { ok: false, code: "invalid_plan", error: "Unsupported billing plan." };
  }
  const appOrigin = allowedAppOrigin(env);
  const success = validatePolarReturnUrl(input.successUrl, env);
  if (!success.ok) return success;
  const back = validatePolarReturnUrl(input.returnUrl, env);
  if (!back.ok) return back;
  const busy = await ports.rateLimit(owner.userId);
  if (busy) return { ok: false, code: "rate_limited", error: busy };
  if (!sameSalesConfig(env, sales.config, appOrigin)) return SALES_CHANGED;
  // Someone whose payment did not show here yet must not pay twice.
  await ports.refresh(owner.userId);
  if (!sameSalesConfig(env, sales.config, appOrigin)) return SALES_CHANGED;
  return createPolarCheckoutSession(input, deps);
}

function sameSalesConfig(
  env: Record<string, string | undefined>,
  previous: PolarBillingConfig,
  appOrigin: string | null,
): boolean {
  const current = resolvePolarSalesConfig(env);
  return (
    current.ok &&
    allowedAppOrigin(env) === appOrigin &&
    JSON.stringify(current.config) === JSON.stringify(previous)
  );
}

const SALES_CHANGED = {
  ok: false,
  code: "billing_unavailable",
  error: "Paid plans are not available on this deployment yet.",
} as const;

/**
 * Create a Polar checkout session bound strictly to the signed-in userId.
 * Never leaks Polar credentials or raw upstream error bodies.
 */
export async function createPolarCheckoutSession(
  input: CheckoutInput,
  deps: PolarCheckoutDeps = {},
): Promise<PolarCheckoutResult> {
  const env = deps.env ?? process.env;
  const sales = resolvePolarSalesConfig(env);
  if (!sales.ok) return sales;
  const { config } = sales;

  const owner = validateCanonicalUserId(input.userId);
  if (!owner.ok) return owner;

  if (input.plan !== "pro" && input.plan !== "team") {
    return { ok: false, code: "invalid_plan", error: "Unsupported billing plan." };
  }
  const productId = config.products[input.plan];
  if (!productId) {
    return { ok: false, code: "invalid_plan", error: "Unsupported billing plan." };
  }

  const site = allowedAppOrigin(env);
  const successCheck = validatePolarReturnUrl(input.successUrl, env);
  if (!successCheck.ok) return successCheck;
  const returnCheck = validatePolarReturnUrl(input.returnUrl, env);
  if (!returnCheck.ok) return returnCheck;

  let account: Awaited<ReturnType<typeof loadAccountForPolarBilling>>;
  try {
    const sql = deps.sql ?? (await (await import("../db.ts")).getSql());
    account = await loadAccountForPolarBilling(sql, owner.userId);
  } catch (error) {
    if (isRuntimeDatabaseUnavailable(error)) {
      return {
        ok: false,
        code: "provider_error",
        error: "Billing is temporarily unavailable. Please try again shortly.",
      };
    }
    throw error;
  }
  if (!account.ok) return account;

  if (
    account.row.billing_subscription_id &&
    account.row.billing_status !== "canceled" &&
    account.row.billing_status !== "incomplete_expired"
  ) {
    return {
      ok: false,
      code: "already_subscribed",
      error:
        "This account already has an active subscription. Open the billing portal to manage or change your plan.",
    };
  }

  const payload: Record<string, unknown> = {
    products: [productId],
    ...(input.plan === "team" ? teamCheckoutSeats : {}),
    external_customer_id: owner.userId,
    metadata: {
      aperture_user_id: owner.userId,
      aperture_plan: input.plan,
    },
    allow_discount_codes: false,
    allow_trial: false,
  };
  const discountId = config.discounts[input.plan];
  if (discountId) payload.discount_id = discountId;
  // Without them the buyer stays on Polar's page after paying, with no way back.
  const successUrl = successCheck.url ?? (site && new URL(AFTER_PAYING, site).href);
  const returnUrl = returnCheck.url ?? (site && new URL("/pricing", site).href);
  if (successUrl) payload.success_url = successUrl;
  if (returnUrl) payload.return_url = returnUrl;

  // Configuration can change while the account read is in flight. Never use an old
  // configuration to start or expose a new payment session.
  if (!sameSalesConfig(env, config, site)) return SALES_CHANGED;
  const send = deps.fetch ?? fetch;
  const upstream = await postPolarJson(config, "checkouts/", payload, send);
  if (!sameSalesConfig(env, config, site)) return SALES_CHANGED;
  if (!upstream.ok) {
    return {
      ok: false,
      code: "provider_error",
      error: "Could not start checkout right now. Please try again later.",
    };
  }

  const parsed = polarCheckoutResponseSchema.safeParse(upstream.body);
  if (!parsed.success) {
    return {
      ok: false,
      code: "provider_error",
      error: "Checkout session could not be verified. Please try again later.",
    };
  }

  const session = parsed.data;
  const nowMs = (deps.now ?? Date.now)();
  const hostedUrl = validatePolarHostedUrl(session.url, config.environment);
  const productMatches =
    (session.product_id ? session.product_id === productId : true) &&
    (session.products ? session.products.some((p) => p.id === productId) : true) &&
    Boolean(session.product_id || session.products?.length);

  if (
    session.external_customer_id !== owner.userId ||
    session.status !== "open" ||
    !(Date.parse(session.expires_at) > nowMs) ||
    !hostedUrl ||
    !productMatches ||
    (input.plan === "team" && !validTeamQuote(upstream.body, productId))
  ) {
    return {
      ok: false,
      code: "provider_error",
      error: "Checkout session could not be verified. Please try again later.",
    };
  }

  return {
    ok: true,
    environment: config.environment,
    checkoutId: session.id,
    url: hostedUrl,
    expiresAt: session.expires_at,
    plan: input.plan,
  };
}

/**
 * Create a Polar customer portal session strictly for the signed-in user's
 * own billing_customer_id. Rejects any cross-owner mismatch.
 */
export async function createPolarPortalSession(
  input: { userId: string },
  deps: PolarCheckoutDeps = {},
): Promise<PolarPortalResult> {
  const env = deps.env ?? process.env;
  const billing = resolvePolarSubscriberConfig(env);
  if (!billing.ok) return billing;
  const { config } = billing;

  const owner = validateCanonicalUserId(input.userId);
  if (!owner.ok) return owner;

  let account: Awaited<ReturnType<typeof loadAccountForPolarBilling>>;
  try {
    const sql = deps.sql ?? (await (await import("../db.ts")).getSql());
    account = await loadAccountForPolarBilling(sql, owner.userId);
  } catch (error) {
    if (isRuntimeDatabaseUnavailable(error)) {
      return {
        ok: false,
        code: "provider_error",
        error: "Billing is temporarily unavailable. Please try again shortly.",
      };
    }
    throw error;
  }
  if (!account.ok) return account;

  const customerId = account.row.billing_customer_id?.trim() ?? "";
  if (!customerId || !SAFE_ID_PATTERN.test(customerId)) {
    return {
      ok: false,
      code: "no_customer",
      error: "This account has no Polar billing profile to manage.",
    };
  }

  const send = deps.fetch ?? fetch;
  const upstream = await postPolarJson(
    config,
    "customer-sessions/",
    { external_customer_id: owner.userId },
    send,
  );
  if (!upstream.ok) {
    // 422: Polar has no customer with this account's id.
    if (upstream.status === 422 || upstream.status === 404) {
      return { ok: false, code: "other_customer", error: OTHER_CUSTOMER };
    }
    return {
      ok: false,
      code: "provider_error",
      error: "Could not open the billing portal right now. Please try again later.",
    };
  }

  const parsed = polarPortalResponseSchema.safeParse(upstream.body);
  if (!parsed.success) {
    return {
      ok: false,
      code: "provider_error",
      error: "Billing portal session could not be verified. Please try again later.",
    };
  }

  const portalUrl = validatePolarHostedUrl(parsed.data.customer_portal_url, config.environment);
  if (parsed.data.customer.external_id === owner.userId && parsed.data.customer.id !== customerId) {
    return { ok: false, code: "other_customer", error: OTHER_CUSTOMER };
  }
  if (parsed.data.customer.external_id !== owner.userId || !portalUrl) {
    return {
      ok: false,
      code: "provider_error",
      error: "Billing portal session could not be verified. Please try again later.",
    };
  }

  return {
    ok: true,
    environment: config.environment,
    url: portalUrl,
  };
}
