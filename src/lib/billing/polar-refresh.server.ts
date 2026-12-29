/**
 * Asks Polar about an account's subscription, for the case that its notice never came. Polar gives
 * a notice up after ten tries, and a site that was closed, down or put back from a copy missed
 * what was sent meanwhile: someone paid and has no plan, or renewed and loses it a week later.
 *
 * It only reads at Polar, and what it finds goes through the same rules as a notice.
 */
import type { Sql, TransactionRunner } from "../db.ts";
import { resolvePolarSubscriberConfig } from "./polar-checkout.server.ts";
import { parsePolarSubscription, polarApiBase, polarWebhookDecision } from "./polar-webhook.ts";
import { lockStoredBilling, storePolarChange } from "./polar-webhook.server.ts";
import { isLiveStatus, type SubscriptionChange } from "./subscription.ts";

/** Someone may be waiting for the checkout that follows. */
const TIMEOUT_MS = 5_000;

export type PolarRefreshDeps = {
  env?: Record<string, string | undefined>;
  sql?: Sql;
  withTransaction?: TransactionRunner;
  fetch?: typeof fetch;
  now?: () => number;
};

/** True when Polar knew something that this account did not have yet. It never throws. */
export async function refreshFromPolar(
  userId: string,
  deps: PolarRefreshDeps = {},
): Promise<boolean> {
  const billing = resolvePolarSubscriberConfig(deps.env ?? process.env);
  if (!billing.ok) return false;
  const { config } = billing;

  const read = async (path: string, query: Record<string, string> = {}): Promise<unknown> => {
    const url = new URL(path, polarApiBase(config.environment));
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
    try {
      const response = await (deps.fetch ?? fetch)(url.href, {
        redirect: "error",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Authorization: `Bearer ${config.accessToken}`, Accept: "application/json" },
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    }
  };
  /** Only what belongs to this account, whatever Polar answered. */
  const changeIn = (data: unknown): SubscriptionChange[] => {
    const parsed = parsePolarSubscription(data, config);
    return parsed.kind === "change" && parsed.change.userId === userId ? [parsed.change] : [];
  };

  try {
    const sql = deps.sql ?? (await (await import("../db.ts")).getSql());
    const [stored] = await sql<{ billing_subscription_id: string | null }>`
      select billing_subscription_id from user_settings where user_id = ${userId}
    `;
    if (!stored) return false;
    const own = stored.billing_subscription_id;
    const [mine, listed] = await Promise.all([
      own ? read(`subscriptions/${encodeURIComponent(own)}`) : null,
      // The checkout names the account in its metadata, which Polar copies to the subscription.
      read("subscriptions/", { "metadata[aperture_user_id]": userId, limit: "20" }),
    ]);
    const items = (listed as { items?: unknown } | null)?.items;
    const others = (Array.isArray(items) ? items.flatMap(changeIn) : []).filter(
      // One that has ended says nothing about an account that never had it.
      (change) => change.subscriptionId !== own && isLiveStatus(change.status),
    );
    const changes = [...changeIn(mine), ...others];
    if (changes.length === 0) return false;

    const run = deps.withTransaction ?? (await import("../db.ts")).withTransaction;
    return await run(async (tx) => {
      let changed = false;
      for (const change of changes) {
        const row = await lockStoredBilling(tx, userId);
        const known =
          row?.billing_subscription_id === change.subscriptionId &&
          row.billing_event_at != null &&
          new Date(row.billing_event_at).getTime() === Date.parse(change.occurredAt);
        if (known) continue;
        const decision = polarWebhookDecision(row, change, (deps.now ?? Date.now)());
        if (decision === "duplicate") {
          // Its own notice ends it. This only reads, so the owner has to look.
          console.error("[billing:polar] a second live subscription", change.subscriptionId);
        }
        if (decision !== "apply" || !(await storePolarChange(tx, change))) continue;
        changed = true;
        console.warn("[billing:polar] a notice never came, asked Polar", change.subscriptionId);
      }
      return changed;
    });
  } catch (error) {
    console.error(
      "[billing:polar] could not ask Polar about an account",
      error instanceof Error ? error.message : error,
    );
    return false;
  }
}
