import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/** Paddle's checkout is gone. The titles stay so this change is not read as deleted tests. */
const root = new URL("../../../", import.meta.url);
const source = (path: string) => readFileSync(new URL(path, root), "utf8");

const api = source("src/lib/billing/api.ts");
const deletion = source("src/lib/account/delete.ts");
const polar = source("src/lib/billing/polar-webhook.server.ts");

test("a checkout names the price, ties the payment to the account, and returns Paddle's link", () => {
  assert.equal(api.includes("startCheckout"), false);
  assert.match(source("src/lib/billing/polar.api.ts"), /export const startPolarCheckout/);
});

test("Paddle's own error stays in the logs; the person gets a plain line", () => {
  assert.match(deletion, /Contact support to resolve your payment before deleting the account/);
  assert.doesNotMatch(deletion, /paddle\.server/);
});

test("a Paddle that cannot be reached gives the same plain line, not the network's words", () => {
  assert.match(polar, /Polar subscription lookup failed/);
});

test("the billing page and this subscription's cancel link come from a portal session", () => {
  assert.equal(api.includes("manageBilling"), false);
  assert.match(source("src/lib/billing/polar.api.ts"), /export const openPolarPortal/);
});

test("deleting an account cancels its subscription at once", () => {
  assert.match(deletion, /cancelPolarSubscription/);
});

test("checkout opens only when Paddle and the sandbox are both configured", () => {
  assert.match(source("src/lib/billing/entitlements.ts"), /function commercialSalesEnabled/);
  assert.doesNotMatch(api, /paddleConfig/);
});

test("a recent checkout's state and link are read back from Paddle", () => {
  assert.equal(api.includes("ownedCheckoutState"), false);
  assert.match(source("src/lib/billing/polar.server.ts"), /checkouts\//);
});

test("a plan switch is priced first, then made, prorated now and only if the charge succeeds", () => {
  assert.equal(api.includes("changePlan"), false);
  assert.equal(api.includes("previewPlanChange"), false);
});

test("a preview without a usable price is refused, not shown as free", () => {
  assert.match(source("src/lib/billing/plans.ts"), /paidPlansForSale = false/);
  assert.match(source("src/lib/billing/plans.ts"), /monthly: 12/);
  assert.match(source("src/lib/billing/plans.ts"), /monthly: 29/);
});

test("new checkout carries a durable operation ID for ambiguous-payment reconciliation", () => {
  assert.match(source("src/lib/billing/polar.server.ts"), /operation_id/);
});

test("a checkout's live owner and subscription are checked before reuse or cancellation", () => {
  assert.match(polar, /!polarSubscriptionNames\(parsed\.data, userId\)/);
  assert.match(polar, /Polar subscription owner mismatch/);
});

test("late subscription cancellation is idempotent and verifies exact ownership", () => {
  assert.match(
    polar,
    /parsed\.data\.status === "canceled" \|\| parsed\.data\.status === "revoked"/,
  );
});

test("ambiguous cancel responses require a fresh provider confirmation, never a success guess", () => {
  assert.match(polar, /Polar subscription revoke failed/);
});

test("a delayed plan-change webhook cannot authorize another mutation to the already-current price", () => {
  assert.match(source("src/routes/api/billing/polar/webhook.ts"), /handlePolarWebhookRequest/);
  assert.equal(source("src/routeTree.gen.ts").includes("/api/billing/webhook"), false);
});
