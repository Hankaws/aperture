/**
 * Polar billing configuration, Standard Webhooks verification, and subscription
 * event normalization. Pure (no database or network), so every billing rule is
 * tested with stubs and signed synthetic deliveries.
 *
 * Legacy Paddle code stays inactive; this module defines the Polar contract
 * that Phase 7 builds on. Production sales remain closed until explicitly
 * enabled by deployment configuration.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ANONYMOUS_POOL_ID, isVisitorUserId } from "../auth/visitor.ts";
import {
  webhookAction,
  type BillingPeriod,
  type PaidPlan,
  type StoredBilling,
  type SubscriptionChange,
} from "./subscription.ts";

export type PolarEnvironment = "sandbox" | "production";

export type PolarBillingConfig = {
  environment: PolarEnvironment;
  accessToken: string;
  webhookSecret: string;
  products: Record<PaidPlan, string>;
  discounts: Partial<Record<PaidPlan, string>>;
};

const MAX_WEBHOOK_BODY_BYTES = 1_000_000;
const WEBHOOK_TOLERANCE_SECONDS = 300;

const polarIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]+$/);

const polarSecretSchema = z
  .string()
  .trim()
  .regex(/^whsec_([A-Za-z0-9+/]+={0,2})$/);

const polarEnvSchema = z.object({
  POLAR_ENVIRONMENT: z.enum(["sandbox", "production"]),
  POLAR_ACCESS_TOKEN: z.string().trim().min(1),
  POLAR_WEBHOOK_SECRET: polarSecretSchema,
  POLAR_PRODUCT_PRO: polarIdSchema,
  POLAR_PRODUCT_TEAM: polarIdSchema,
  POLAR_DISCOUNT_PRO: polarIdSchema.optional(),
  POLAR_DISCOUNT_TEAM: polarIdSchema.optional(),
});

function decodeWebhookSecret(secret: string | undefined): Buffer | null {
  const match = secret?.trim().match(/^whsec_([A-Za-z0-9+/]+={0,2})$/);
  if (!match?.[1]) return null;
  const key = Buffer.from(match[1], "base64");
  return key.length >= 16 ? key : null;
}

/**
 * Parse Polar billing settings from environment variables.
 * Fails closed (returns null) unless every required setting is present,
 * the Pro and Team products are distinct, and the webhook secret is valid.
 */
export function polarBillingConfig(
  env: Record<string, string | undefined>,
): PolarBillingConfig | null {
  const normalized: Record<string, string | undefined> = {
    POLAR_ENVIRONMENT: env.POLAR_ENVIRONMENT?.trim(),
    POLAR_ACCESS_TOKEN: env.POLAR_ACCESS_TOKEN?.trim(),
    POLAR_WEBHOOK_SECRET: env.POLAR_WEBHOOK_SECRET?.trim(),
    POLAR_PRODUCT_PRO: env.POLAR_PRODUCT_PRO?.trim(),
    POLAR_PRODUCT_TEAM: env.POLAR_PRODUCT_TEAM?.trim(),
    POLAR_DISCOUNT_PRO: env.POLAR_DISCOUNT_PRO?.trim() || undefined,
    POLAR_DISCOUNT_TEAM: env.POLAR_DISCOUNT_TEAM?.trim() || undefined,
  };
  const parsed = polarEnvSchema.safeParse(normalized);
  if (!parsed.success) return null;
  const cfg = parsed.data;
  if (cfg.POLAR_PRODUCT_PRO === cfg.POLAR_PRODUCT_TEAM) return null;
  if (
    cfg.POLAR_DISCOUNT_PRO &&
    cfg.POLAR_DISCOUNT_TEAM &&
    cfg.POLAR_DISCOUNT_PRO === cfg.POLAR_DISCOUNT_TEAM
  ) {
    return null;
  }
  if (!decodeWebhookSecret(cfg.POLAR_WEBHOOK_SECRET)) return null;
  const discounts: Partial<Record<PaidPlan, string>> = {};
  if (cfg.POLAR_DISCOUNT_PRO) discounts.pro = cfg.POLAR_DISCOUNT_PRO;
  if (cfg.POLAR_DISCOUNT_TEAM) discounts.team = cfg.POLAR_DISCOUNT_TEAM;
  return {
    environment: cfg.POLAR_ENVIRONMENT,
    accessToken: cfg.POLAR_ACCESS_TOKEN,
    webhookSecret: cfg.POLAR_WEBHOOK_SECRET,
    products: {
      pro: cfg.POLAR_PRODUCT_PRO,
      team: cfg.POLAR_PRODUCT_TEAM,
    },
    discounts,
  };
}

export function polarApiBase(environment: PolarEnvironment): string {
  return environment === "sandbox"
    ? "https://sandbox-api.polar.sh/v1/"
    : "https://api.polar.sh/v1/";
}

export function polarOrigin(environment: PolarEnvironment): string {
  return environment === "sandbox" ? "https://sandbox.polar.sh" : "https://polar.sh";
}

export function planForPolarProduct(
  config: PolarBillingConfig,
  productId: string,
): PaidPlan | null {
  if (productId === config.products.pro) return "pro";
  if (productId === config.products.team) return "team";
  return null;
}

export type PolarWebhookVerification =
  | { ok: true; deliveryId: string; timestamp: number }
  | {
      ok: false;
      reason:
        | "invalid_secret"
        | "missing_headers"
        | "body_too_large"
        | "invalid_timestamp"
        | "timestamp_out_of_window"
        | "invalid_signature";
    };

/**
 * Verify a Polar Standard Webhooks delivery against the raw request body.
 * Must be called on the exact unmodified body before JSON parsing.
 */
export function verifyPolarWebhookSignature(
  headers: Headers,
  rawBody: string,
  secret: string | undefined,
  nowSeconds = Math.floor(Date.now() / 1000),
): PolarWebhookVerification {
  const key = decodeWebhookSecret(secret);
  if (!key) return { ok: false, reason: "invalid_secret" };
  if (Buffer.byteLength(rawBody) > MAX_WEBHOOK_BODY_BYTES) {
    return { ok: false, reason: "body_too_large" };
  }
  const deliveryId = headers.get("webhook-id")?.trim();
  const stampRaw = headers.get("webhook-timestamp")?.trim();
  const signatureHeader = headers.get("webhook-signature")?.trim();
  if (!deliveryId || !stampRaw || !signatureHeader) {
    return { ok: false, reason: "missing_headers" };
  }
  if (!/^\d+$/.test(stampRaw)) {
    return { ok: false, reason: "invalid_timestamp" };
  }
  const timestamp = Number(stampRaw);
  if (
    !Number.isSafeInteger(timestamp) ||
    Math.abs(nowSeconds - timestamp) > WEBHOOK_TOLERANCE_SECONDS
  ) {
    return { ok: false, reason: "timestamp_out_of_window" };
  }
  const expectedMac = createHmac("sha256", key)
    .update(`${deliveryId}.${stampRaw}.${rawBody}`)
    .digest();
  const matched = signatureHeader.split(/\s+/).some((entry) => {
    const candidate = entry.match(/^v1,([A-Za-z0-9+/]+={0,2})$/)?.[1];
    if (!candidate) return false;
    const digest = Buffer.from(candidate, "base64");
    return digest.length === expectedMac.length && timingSafeEqual(digest, expectedMac);
  });
  if (!matched) return { ok: false, reason: "invalid_signature" };
  return { ok: true, deliveryId, timestamp };
}

const isoDate = z.string().datetime({ offset: true });

const polarSubscriptionDataSchema = z.object({
  id: polarIdSchema,
  customer_id: polarIdSchema,
  product_id: polarIdSchema,
  status: z.enum([
    "incomplete",
    "incomplete_expired",
    "trialing",
    "active",
    "past_due",
    "canceled",
    "unpaid",
    "revoked",
  ]),
  recurring_interval: z.enum(["month", "year"]),
  current_period_end: isoDate.nullable().optional(),
  cancel_at_period_end: z.boolean().optional().default(false),
  canceled_at: isoDate.nullable().optional(),
  created_at: isoDate,
  modified_at: isoDate.nullable().optional(),
  customer: z
    .object({
      id: polarIdSchema.optional(),
      external_id: z.string().trim().min(1).nullable().optional(),
    })
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const polarEnvelopeSchema = z.object({
  type: z.string().min(1),
  timestamp: isoDate.optional(),
  data: z.unknown(),
});

function normalizePolarStatus(
  eventType: string,
  rawStatus: z.infer<typeof polarSubscriptionDataSchema>["status"],
): string {
  if (eventType === "subscription.revoked" || rawStatus === "revoked") return "canceled";
  return rawStatus;
}

function periodFromInterval(interval: "month" | "year"): BillingPeriod {
  return interval === "year" ? "yearly" : "monthly";
}

export type PolarEventParseResult =
  | { kind: "change"; eventType: string; change: SubscriptionChange }
  | {
      kind: "ignored";
      reason:
        | "non_subscription_event"
        | "invalid_payload"
        | "unknown_product"
        | "missing_owner"
        | "disallowed_owner";
    };

/**
 * Parse a verified Polar webhook payload into a normalized SubscriptionChange.
 * Non-subscription events, unknown products, missing owners, and anonymous/visitor
 * accounts are rejected fail-closed.
 */
export function parsePolarSubscriptionEvent(
  rawBody: string,
  config: PolarBillingConfig,
): PolarEventParseResult {
  let decoded: unknown;
  try {
    decoded = JSON.parse(rawBody);
  } catch {
    return { kind: "ignored", reason: "invalid_payload" };
  }
  const envelope = polarEnvelopeSchema.safeParse(decoded);
  if (!envelope.success) return { kind: "ignored", reason: "invalid_payload" };
  const { type, timestamp, data } = envelope.data;
  if (!type.startsWith("subscription.")) {
    return { kind: "ignored", reason: "non_subscription_event" };
  }
  const parsed = polarSubscriptionDataSchema.safeParse(data);
  if (!parsed.success) return { kind: "ignored", reason: "invalid_payload" };
  const sub = parsed.data;
  if (sub.customer?.id && sub.customer.id !== sub.customer_id) {
    return { kind: "ignored", reason: "invalid_payload" };
  }
  const plan = planForPolarProduct(config, sub.product_id);
  if (!plan) return { kind: "ignored", reason: "unknown_product" };

  const userId = sub.customer?.external_id?.trim() || null;
  if (!userId) return { kind: "ignored", reason: "missing_owner" };
  if (userId === ANONYMOUS_POOL_ID || isVisitorUserId(userId)) {
    return { kind: "ignored", reason: "disallowed_owner" };
  }

  const status = normalizePolarStatus(type, sub.status);
  const ended = status === "canceled" || status === "unpaid" || status === "incomplete_expired";
  const periodEnd = sub.current_period_end ?? null;
  if (!ended && (status === "active" || status === "trialing") && !periodEnd) {
    return { kind: "ignored", reason: "invalid_payload" };
  }
  const occurredAt = sub.modified_at ?? timestamp ?? sub.created_at;
  const cancelAt = ended
    ? (sub.canceled_at ?? occurredAt)
    : sub.cancel_at_period_end
      ? periodEnd
      : null;

  return {
    kind: "change",
    eventType: type,
    change: {
      userId,
      customerId: sub.customer_id,
      subscriptionId: sub.id,
      plan,
      period: periodFromInterval(sub.recurring_interval),
      status,
      periodEnd,
      cancelAt,
      occurredAt,
    },
  };
}

/**
 * Decide what a normalized Polar subscription change should do to a stored
 * account row, reusing the canonical subscription transition rules.
 */
export function polarWebhookDecision(
  row: StoredBilling | null | undefined,
  change: SubscriptionChange,
  now = Date.now(),
): "apply" | "stale" | "duplicate" | "ignore" {
  if (change.userId === ANONYMOUS_POOL_ID || isVisitorUserId(change.userId)) {
    return "ignore";
  }
  return webhookAction(row, change, now);
}
