/**
 * Server-side Polar webhook handler with Standard Webhooks verification,
 * idempotent delivery receipts, and atomic account state transitions.
 *
 * Fails closed unless APERTURE_BILLING_PROVIDER=polar and all required Polar
 * environment settings are valid.
 */
import { z } from "zod";
import type { Sql, TransactionRunner } from "../db.ts";
import { isRuntimeDatabaseUnavailable } from "../runtime-database.ts";
import { readCapped } from "../security/read-capped.ts";
import { activeBillingProvider } from "./entitlements.ts";
import {
  parsePolarSubscriptionEvent,
  polarApiBase,
  polarBillingConfig,
  polarSubscriptionNames,
  polarWebhookDecision,
  verifyPolarWebhookSignature,
  type PolarBillingConfig,
} from "./polar-webhook.ts";
import type { StoredBilling, SubscriptionChange } from "./subscription.ts";

const MAX_BODY_BYTES = 1_000_000;
const PROVIDER = "polar";
const POLAR_API_TIMEOUT_MS = 15_000;
/** Two calls while Polar waits: it takes no answer within ten seconds for a failure, and sends again. */
const NOTICE_API_TIMEOUT_MS = 4_000;

type StoredRow = StoredBilling & {
  billing_operation_kind: string | null;
};

class RetryableWebhookError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "RetryableWebhookError";
    this.status = status;
  }
}

export type CancelPolarSubscriptionFn = (
  config: PolarBillingConfig,
  subscriptionId: string,
  userId: string,
) => Promise<void>;

export type PolarWebhookDeps = {
  env?: Record<string, string | undefined>;
  withTransaction?: TransactionRunner;
  now?: () => number;
  cancelSubscription?: CancelPolarSubscriptionFn;
};

const polarRemoteSubscriptionSchema = z.object({
  id: z.string().min(1),
  status: z.string().min(1),
  customer: z
    .object({
      external_id: z.string().trim().min(1).nullable().optional(),
    })
    .optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

/**
 * Verify a subscription's owner and revoke it in Polar if still live.
 * Used when a live subscription arrives for a deleted account or as a second
 * concurrent live subscription for an account that already has one.
 */
export async function cancelPolarSubscription(
  config: PolarBillingConfig,
  subscriptionId: string,
  userId: string,
  timeoutMs = POLAR_API_TIMEOUT_MS,
): Promise<void> {
  const url = new URL(
    `subscriptions/${encodeURIComponent(subscriptionId)}`,
    polarApiBase(config.environment),
  );
  const headers = {
    Authorization: `Bearer ${config.accessToken}`,
    Accept: "application/json",
  };
  const inspectRes = await fetch(url, {
    method: "GET",
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (inspectRes.status === 404 || inspectRes.status === 410) return;
  if (!inspectRes.ok) {
    throw new Error(`Polar subscription lookup failed (${inspectRes.status}).`);
  }
  const parsed = polarRemoteSubscriptionSchema.safeParse(await inspectRes.json());
  if (!parsed.success || parsed.data.id !== subscriptionId) {
    throw new Error("Unexpected Polar subscription payload.");
  }
  if (!polarSubscriptionNames(parsed.data, userId)) {
    throw new Error("Polar subscription owner mismatch.");
  }
  if (parsed.data.status === "canceled" || parsed.data.status === "revoked") {
    return;
  }
  const revokeRes = await fetch(url, {
    method: "DELETE",
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (revokeRes.status === 404 || revokeRes.status === 410) return;
  if (!revokeRes.ok) {
    throw new Error(`Polar subscription revoke failed (${revokeRes.status}).`);
  }
}

function isPgErrorCode(error: unknown, ...codes: string[]): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string" &&
    codes.includes(error.code)
  );
}

async function claimDeliveryReceipt(
  tx: Sql,
  input: {
    deliveryId: string;
    eventType: string;
    subscriptionId: string | null;
    customerId: string | null;
  },
): Promise<boolean> {
  const claimed = await tx<{ delivery_id: string }>`
    insert into billing_webhook_deliveries (
      provider, delivery_id, event_type, subscription_id, customer_id, outcome
    )
    values (
      ${PROVIDER},
      ${input.deliveryId},
      ${input.eventType},
      ${input.subscriptionId},
      ${input.customerId},
      'processing'
    )
    on conflict (provider, delivery_id) do nothing
    returning delivery_id
  `;
  return claimed.length > 0;
}

async function finalizeDeliveryReceipt(
  tx: Sql,
  deliveryId: string,
  outcome: string,
): Promise<void> {
  await tx`
    update billing_webhook_deliveries
    set outcome = ${outcome}
    where provider = ${PROVIDER} and delivery_id = ${deliveryId}
  `;
}

/** Polar signed it and it changed nothing here, so someone may have paid and got nothing. */
function reportUnused(reason: string, eventType: string, deliveryId: string): void {
  // Orders, checkouts and customers are told about too, and mean nothing here.
  if (reason === "non_subscription_event") return;
  console.error("[billing:polar] a notice changed nothing", reason, eventType, deliveryId);
}

/** The account's stored billing, locked until the transaction ends. */
export async function lockStoredBilling(tx: Sql, userId: string): Promise<StoredRow | undefined> {
  const stored = await tx<StoredRow>`
    select plan, billing_subscription_id, billing_status, billing_period_end, billing_cancel_at,
           billing_past_due_since, billing_event_at, billing_operation_kind
    from user_settings
    where user_id = ${userId}
    for update
  `;
  return stored[0];
}

/**
 * Stores what Polar says about the account's subscription, and gives the team it owns the seats
 * that are paid for. False when the account is being deleted.
 */
export async function storePolarChange(tx: Sql, change: SubscriptionChange): Promise<boolean> {
  const updated = await tx<{ user_id: string }>`
    update user_settings set
      plan = ${change.plan},
      billing_interval = ${change.period},
      billing_customer_id = ${change.customerId},
      billing_subscription_id = ${change.subscriptionId},
      billing_status = ${change.status},
      billing_period_end = ${change.periodEnd},
      billing_cancel_at = ${change.cancelAt},
      billing_past_due_since = case
        when ${change.status} = 'past_due' then
          case when billing_subscription_id is not distinct from ${change.subscriptionId}::text
            then coalesce(billing_past_due_since, ${change.occurredAt}::timestamptz)
            else ${change.occurredAt}::timestamptz
          end
        else null
      end,
      billing_event_at = ${change.occurredAt},
      billing_seats = ${change.seats ?? null},
      updated_at = now()
    where user_id = ${change.userId}
      and billing_operation_kind is distinct from 'delete'
    returning user_id
  `;
  if (updated.length === 0) return false;
  if (change.seats) {
    // Locked as team-org.server.ts locks it: this waits for a change that is under way there.
    const [team] = await tx<{ id: string; seats: number }>`
      select o.id, o.seats from billing_orgs o
        join billing_org_members m on m.org_id = o.id
       where m.user_id = ${change.userId} and m.role = 'owner'
         for update of o
    `;
    if (team && Number(team.seats) !== change.seats) {
      await tx`
        update billing_orgs set seats = ${change.seats}, updated_at = now() where id = ${team.id}
      `;
      await tx`
        insert into billing_org_events (org_id, action, before_value, after_value)
        values (${team.id}, 'seats_paid', ${String(team.seats)}, ${String(change.seats)})
      `;
    }
  }
  return true;
}

/**
 * Handle an incoming POST /api/billing/polar/webhook request.
 */
export async function handlePolarWebhookRequest(
  request: Request,
  deps: PolarWebhookDeps = {},
): Promise<Response> {
  const env = deps.env ?? process.env;
  if (activeBillingProvider(env) !== "polar") {
    return new Response("Polar billing is not configured", { status: 503 });
  }
  const config = polarBillingConfig(env);
  if (!config) {
    return new Response("Polar billing is not configured", { status: 503 });
  }

  const raw = await readCapped(request, MAX_BODY_BYTES);
  if (raw === null) return new Response("Too large", { status: 413 });

  const nowMs = (deps.now ?? Date.now)();
  const verified = verifyPolarWebhookSignature(
    request.headers,
    raw,
    config.webhookSecret,
    Math.floor(nowMs / 1000),
  );
  if (!verified.ok) {
    if (verified.reason === "body_too_large") {
      return new Response("Too large", { status: 413 });
    }
    if (verified.reason === "invalid_secret") {
      return new Response("Polar billing is not configured", { status: 503 });
    }
    return new Response("Invalid signature", { status: 401 });
  }

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  const eventType =
    typeof parsedJson === "object" &&
    parsedJson !== null &&
    "type" in parsedJson &&
    typeof (parsedJson as { type?: unknown }).type === "string"
      ? (parsedJson as { type: string }).type
      : "unknown";

  const parsedEvent = parsePolarSubscriptionEvent(raw, config);
  const runInTx = deps.withTransaction ?? (await import("../db.ts")).withTransaction;
  const cancelSub: CancelPolarSubscriptionFn =
    deps.cancelSubscription ??
    ((cfg, id, userId) => cancelPolarSubscription(cfg, id, userId, NOTICE_API_TIMEOUT_MS));

  try {
    const body = await runInTx(async (tx) => {
      if (parsedEvent.kind === "ignored") {
        const claimed = await claimDeliveryReceipt(tx, {
          deliveryId: verified.deliveryId,
          eventType,
          subscriptionId: null,
          customerId: null,
        });
        if (!claimed) {
          return { ok: true, applied: false, duplicate: true };
        }
        await finalizeDeliveryReceipt(tx, verified.deliveryId, `ignored:${parsedEvent.reason}`);
        reportUnused(parsedEvent.reason, eventType, verified.deliveryId);
        return { ok: true, applied: false, reason: parsedEvent.reason };
      }

      const { change } = parsedEvent;
      const claimed = await claimDeliveryReceipt(tx, {
        deliveryId: verified.deliveryId,
        eventType: parsedEvent.eventType,
        subscriptionId: change.subscriptionId,
        customerId: change.customerId,
      });
      if (!claimed) {
        return { ok: true, applied: false, duplicate: true };
      }

      const [fence] = await tx<{ deleted: boolean }>`
        select aperture_account_deleted(${change.userId}) as deleted
      `;
      if (fence?.deleted) {
        const ended =
          change.status === "canceled" ||
          change.status === "unpaid" ||
          change.status === "incomplete_expired";
        if (ended) {
          await finalizeDeliveryReceipt(tx, verified.deliveryId, "deleted_account_ignored");
          return { ok: true, applied: false };
        }
        try {
          await cancelSub(config, change.subscriptionId, change.userId);
        } catch {
          throw new RetryableWebhookError(
            503,
            "Could not confirm deleted-account subscription cancellation",
          );
        }
        console.warn(
          "[billing:polar] confirmed cancellation for deleted account; review any payment in Polar",
          change.subscriptionId,
        );
        await finalizeDeliveryReceipt(tx, verified.deliveryId, "deleted_account_cancelled");
        return { ok: true, applied: false, cancelled: true };
      }

      const row = await lockStoredBilling(tx, change.userId);

      if (row?.billing_operation_kind === "delete") {
        throw new RetryableWebhookError(503, "Account deletion in progress, retry");
      }

      if (!row) {
        const [gone] = await tx<{ deleted: boolean }>`
          select aperture_account_deleted(${change.userId}) as deleted
        `;
        if (gone?.deleted) {
          throw new RetryableWebhookError(503, "Account deletion in progress, retry");
        }
        await finalizeDeliveryReceipt(tx, verified.deliveryId, "missing_account");
        reportUnused("missing_account", eventType, verified.deliveryId);
        return { ok: true, applied: false, reason: "missing_account" };
      }

      const decision = polarWebhookDecision(row, change, nowMs);
      if (decision === "duplicate") {
        try {
          await cancelSub(config, change.subscriptionId, change.userId);
        } catch {
          throw new RetryableWebhookError(503, "Could not cancel a second subscription");
        }
        console.error(
          "[billing:polar] cancelled a second live subscription; refund its payment in Polar",
          change.subscriptionId,
          change.customerId,
        );
        await finalizeDeliveryReceipt(tx, verified.deliveryId, "duplicate_subscription_cancelled");
        return { ok: true, applied: false, cancelled: true };
      }

      if (decision !== "apply") {
        await finalizeDeliveryReceipt(tx, verified.deliveryId, decision);
        return { ok: true, applied: false, reason: decision };
      }

      try {
        if (!(await storePolarChange(tx, change))) {
          throw new RetryableWebhookError(503, "Account busy, retry");
        }
      } catch (error) {
        if (isPgErrorCode(error, "PFD01", "PFD02")) {
          throw new RetryableWebhookError(503, "Account deletion in progress, retry");
        }
        throw error;
      }

      await finalizeDeliveryReceipt(tx, verified.deliveryId, "applied");
      return { ok: true, applied: true };
    });

    return Response.json(body);
  } catch (error) {
    if (error instanceof RetryableWebhookError) {
      return new Response(error.message, { status: error.status });
    }
    if (isRuntimeDatabaseUnavailable(error)) {
      return new Response("Database unavailable, retry", { status: 503 });
    }
    throw error;
  }
}
