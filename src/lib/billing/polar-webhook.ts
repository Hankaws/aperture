/**
 * Polar Standard Webhooks verification and subscription event normalization.
 * Pure (no database or network), so every billing rule is tested with stubs
 * and signed synthetic deliveries.
 *
 * The settings parser lives in polar-config.ts so a page can ask whether
 * checkout is open without loading Node's crypto.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ANONYMOUS_POOL_ID, isVisitorUserId } from "../auth/visitor.ts";
import {
  decodeWebhookSecret,
  planForPolarProduct,
  type PolarBillingConfig,
} from "./polar-config.ts";
import {
  webhookAction,
  type BillingPeriod,
  type StoredBilling,
  type SubscriptionChange,
} from "./subscription.ts";

export {
  decodeWebhookSecret,
  planForPolarProduct,
  polarApiBase,
  polarBillingConfig,
  polarOrigin,
  type PolarBillingConfig,
  type PolarEnvironment,
} from "./polar-config.ts";

const MAX_WEBHOOK_BODY_BYTES = 1_000_000;
const WEBHOOK_TOLERANCE_SECONDS = 300;

const polarIdSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]+$/);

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
  if (new TextEncoder().encode(rawBody).length > MAX_WEBHOOK_BODY_BYTES) {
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
    const digest = Uint8Array.from(atob(candidate), (char) => char.charCodeAt(0));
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
  // Polar adds statuses ("paused", "trial_ended"). One that is not known here is stored as it is,
  // and `effectivePlan` gives no paid plan for it.
  status: z.string().regex(/^[a-z_]{1,40}$/),
  recurring_interval: z.enum(["month", "year"]),
  current_period_end: isoDate.nullable().optional(),
  cancel_at_period_end: z.boolean().optional().default(false),
  canceled_at: isoDate.nullable().optional(),
  created_at: isoDate,
  modified_at: isoDate.nullable().optional(),
  // A count that makes no sense must not cost anyone the plan they paid for.
  seats: z.number().int().positive().nullish().catch(null),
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

function normalizePolarStatus(eventType: string, rawStatus: string): string {
  if (eventType === "subscription.revoked" || rawStatus === "revoked") return "canceled";
  return rawStatus;
}

type PolarOwnerFields = {
  metadata?: Record<string, unknown>;
  customer?: { external_id?: string | null };
};

/** The account that started the checkout: Polar copies the checkout's metadata to the subscription. */
function startedBy(sub: PolarOwnerFields): string | null {
  const id = sub.metadata?.aperture_user_id;
  return (typeof id === "string" && id.trim()) || null;
}

/**
 * The account a subscription belongs to: the one that started its checkout. The customer's external
 * id decides only without that (a subscription made in Polar's dashboard). Polar links a checkout
 * to the customer it already knows by the buyer's email address, and that customer can carry the id
 * of another account: a second one of the same person, or one deleted since.
 */
export function polarSubscriptionOwner(sub: PolarOwnerFields): string | null {
  return startedBy(sub) ?? (sub.customer?.external_id?.trim() || null);
}

/** Whether `userId` may end this subscription: it started it, or is the customer it is kept under. */
export function polarSubscriptionNames(sub: PolarOwnerFields, userId: string): boolean {
  return startedBy(sub) === userId || sub.customer?.external_id?.trim() === userId;
}

function periodFromInterval(interval: "month" | "year"): BillingPeriod {
  return interval === "year" ? "yearly" : "monthly";
}

export type PolarIgnoredReason =
  | "non_subscription_event"
  | "invalid_payload"
  | "unknown_product"
  | "missing_owner"
  | "disallowed_owner";

export type PolarSubscriptionParseResult =
  { kind: "change"; change: SubscriptionChange } | { kind: "ignored"; reason: PolarIgnoredReason };

export type PolarEventParseResult =
  | { kind: "change"; eventType: string; change: SubscriptionChange }
  | { kind: "ignored"; reason: PolarIgnoredReason };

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
  const result = parsePolarSubscription(data, config, { eventType: type, timestamp });
  return result.kind === "change" ? { ...result, eventType: type } : result;
}

/**
 * One subscription as Polar's API and its notices describe it, as a normalized change. `event` is
 * what the notice around it says; without one it was read from the API.
 */
export function parsePolarSubscription(
  data: unknown,
  config: PolarBillingConfig,
  event: { eventType?: string; timestamp?: string } = {},
): PolarSubscriptionParseResult {
  const parsed = polarSubscriptionDataSchema.safeParse(data);
  if (!parsed.success) return { kind: "ignored", reason: "invalid_payload" };
  const sub = parsed.data;
  if (sub.customer?.id && sub.customer.id !== sub.customer_id) {
    return { kind: "ignored", reason: "invalid_payload" };
  }
  const plan = planForPolarProduct(config, sub.product_id);
  if (!plan) return { kind: "ignored", reason: "unknown_product" };

  const userId = polarSubscriptionOwner(sub);
  if (!userId) return { kind: "ignored", reason: "missing_owner" };
  if (userId === ANONYMOUS_POOL_ID || isVisitorUserId(userId)) {
    return { kind: "ignored", reason: "disallowed_owner" };
  }

  const status = normalizePolarStatus(event.eventType ?? "", sub.status);
  const ended = status === "canceled" || status === "unpaid" || status === "incomplete_expired";
  const periodEnd = sub.current_period_end ?? null;
  if (!ended && (status === "active" || status === "trialing") && !periodEnd) {
    return { kind: "ignored", reason: "invalid_payload" };
  }
  const occurredAt = sub.modified_at ?? event.timestamp ?? sub.created_at;
  const cancelAt = ended
    ? (sub.canceled_at ?? occurredAt)
    : sub.cancel_at_period_end
      ? periodEnd
      : null;

  return {
    kind: "change",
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
      seats: plan === "team" ? (sub.seats ?? null) : null,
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
