import { foundingOffer } from "./founding.ts";
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import {
  cancelNow,
  assertOwnedPlanChange,
  cancelOwnedCheckout,
  cancelOwnedSubscription,
  ownedCheckoutState,
  changeSubscription,
  checkoutOpen,
  checkoutReady,
  planChangeOpen,
  checkoutState,
  createCheckout,
  portalLinks,
  previewChange,
} from "./paddle.server.ts";
import type { BillingConfig } from "./subscription.ts";

const config: BillingConfig = {
  environment: "sandbox",
  apiKey: "pdl_sdbx_apikey_test",
  webhookSecret: "secret",
  clientToken: "test_token",
  prices: {
    pro: { monthly: "pri_pm", yearly: "pri_py" },
    team: { monthly: "pri_tm", yearly: "pri_ty" },
  },
};

type Sent = { url: string; method: string; headers: Record<string, string>; body: unknown };
const realFetch = globalThis.fetch;
function answer(status: number, json: unknown): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({
      url,
      method: String(init.method),
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    return new Response(JSON.stringify(json), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }) as typeof fetch;
  return sent;
}
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("a checkout names the price, ties the payment to the account, and returns Paddle's link", async () => {
  const sent = answer(201, {
    data: { id: "txn_1", checkout: { url: "https://example.test/billing/pay?_ptxn=txn_1" } },
  });
  const checkout = await createCheckout(config, {
    userId: "user_1",
    plan: "team",
    period: "yearly",
    customerId: null,
  });
  // The id is kept, so a second checkout can reopen this one instead of charging twice.
  assert.deepEqual(checkout, { url: "https://example.test/billing/pay?_ptxn=txn_1", id: "txn_1" });
  assert.equal(sent[0]!.url, "https://sandbox-api.paddle.com/transactions");
  assert.equal(sent[0]!.method, "POST");
  assert.equal(sent[0]!.headers.Authorization, "Bearer pdl_sdbx_apikey_test");
  assert.deepEqual(sent[0]!.body, {
    items: [{ price_id: "pri_ty", quantity: 1 }],
    custom_data: { user_id: "user_1" },
    collection_mode: "automatic",
  });
  answer(201, { data: { checkout: { url: "u" } } });
  // A returning customer is passed on, so Paddle keeps one customer per account.
  const again = answer(201, { data: { checkout: { url: "u" } } });
  await createCheckout(config, {
    userId: "user_1",
    plan: "pro",
    period: "monthly",
    customerId: "ctm_9",
  });
  assert.equal((again[0]!.body as { customer_id?: string }).customer_id, "ctm_9");
});

test("Paddle's own error stays in the logs; the person gets a plain line", async () => {
  answer(400, {
    error: {
      code: "transaction_default_checkout_url_not_set",
      detail: "Set a default payment link",
    },
  });
  const logged: unknown[] = [];
  const realError = console.error;
  console.error = (...args: unknown[]) => logged.push(args);
  try {
    await assert.rejects(
      createCheckout(config, { userId: "u", plan: "pro", period: "monthly", customerId: null }),
      /did not answer/,
    );
  } finally {
    console.error = realError;
  }
  assert.match(JSON.stringify(logged), /transaction_default_checkout_url_not_set/);
});

test("a Paddle that cannot be reached gives the same plain line, not the network's words", async () => {
  globalThis.fetch = (async () => {
    throw new TypeError("fetch failed");
  }) as typeof fetch;
  const realError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      createCheckout(config, { userId: "u", plan: "pro", period: "monthly", customerId: null }),
      /^Error: The payment provider did not answer/,
    );
  } finally {
    console.error = realError;
  }
});

test("the billing page and this subscription's cancel link come from a portal session", async () => {
  const sent = answer(201, {
    data: {
      urls: {
        general: { overview: "https://customer-portal.paddle.com/cpl_1" },
        subscriptions: [
          { id: "sub_1", cancel_subscription: "https://customer-portal.paddle.com/cpl_1/cancel" },
        ],
      },
    },
  });
  const links = await portalLinks(config, "ctm_1", "sub_1");
  assert.deepEqual(links, {
    overview: "https://customer-portal.paddle.com/cpl_1",
    cancel: "https://customer-portal.paddle.com/cpl_1/cancel",
  });
  assert.equal(sent[0]!.url, "https://sandbox-api.paddle.com/customers/ctm_1/portal-sessions");
  assert.deepEqual(sent[0]!.body, { subscription_ids: ["sub_1"] });
});

test("deleting an account cancels its subscription at once", async () => {
  const sent = answer(200, { data: { id: "sub_1", status: "canceled" } });
  await cancelNow(config, "sub_1");
  assert.equal(sent[0]!.url, "https://sandbox-api.paddle.com/subscriptions/sub_1/cancel");
  assert.deepEqual(sent[0]!.body, { effective_from: "immediately" });
});

test("Paddle and sandbox configuration make checkout ready but cannot publish paid plans", () => {
  const names = [
    "PADDLE_ENVIRONMENT",
    "PADDLE_API_KEY",
    "PADDLE_WEBHOOK_SECRET",
    "PADDLE_CLIENT_TOKEN",
    "PADDLE_PRICE_PRO_MONTHLY",
    "PADDLE_PRICE_PRO_YEARLY",
    "PADDLE_PRICE_TEAM_MONTHLY",
    "PADDLE_PRICE_TEAM_YEARLY",
    "VERCEL_SANDBOX_TOKEN",
    "VERCEL_TEAM_ID",
    "VERCEL_PROJECT_ID",
  ];
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  try {
    for (const name of names) delete process.env[name];
    assert.equal(checkoutReady(), false);
    assert.equal(checkoutOpen(), false);
    process.env.PADDLE_ENVIRONMENT = "sandbox";
    for (const name of names.slice(1, 8)) process.env[name] = "x";
    // Paddle alone is not enough: a paid plan sells sandbox runs.
    assert.equal(checkoutReady(), false);
    assert.equal(checkoutOpen(), false);
    for (const name of names.slice(8)) process.env[name] = "x";
    assert.equal(checkoutReady(), true);
    assert.equal(planChangeOpen(), false);
    assert.equal(checkoutOpen(), false);
  } finally {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
});

test("a recent checkout's state and link are read back from Paddle", async () => {
  const sent = answer(200, {
    data: {
      id: "txn_1",
      status: "ready",
      checkout: { url: "https://example.test/billing/pay?_ptxn=txn_1" },
    },
  });
  assert.deepEqual(await checkoutState(config, "txn_1"), {
    status: "ready",
    url: "https://example.test/billing/pay?_ptxn=txn_1",
  });
  assert.equal(sent[0]!.url, "https://sandbox-api.paddle.com/transactions/txn_1");
  assert.equal(sent[0]!.method, "GET");
  answer(200, { data: { id: "txn_1", status: "completed", checkout: null } });
  assert.deepEqual(await checkoutState(config, "txn_1"), { status: "completed", url: null });
});

test("a plan switch is priced first, then made, prorated now and only if the charge succeeds", async () => {
  const preview = answer(200, {
    data: {
      status: "active",
      update_summary: {
        credit: { amount: "1200", currency_code: "USD" },
        charge: { amount: "3050", currency_code: "USD" },
        result: { action: "charge", amount: "1850", currency_code: "USD" },
      },
    },
  });
  assert.deepEqual(await previewChange(config, "sub_1", "team", "monthly"), {
    action: "charge",
    amount: "1850",
    currency: "USD",
  });
  const body = {
    items: [{ price_id: "pri_tm", quantity: 1 }],
    proration_billing_mode: "prorated_immediately",
    on_payment_failure: "prevent_change",
  };
  assert.equal(preview[0]!.url, "https://sandbox-api.paddle.com/subscriptions/sub_1/preview");
  assert.equal(preview[0]!.method, "PATCH");
  assert.deepEqual(preview[0]!.body, body);

  const made = answer(200, { data: { id: "sub_1", status: "active" } });
  await changeSubscription(config, "sub_1", "team", "monthly");
  assert.equal(made[0]!.url, "https://sandbox-api.paddle.com/subscriptions/sub_1");
  assert.equal(made[0]!.method, "PATCH");
  assert.deepEqual(made[0]!.body, body);
});

test("a preview without a usable price is refused, not shown as free", async () => {
  for (const result of [
    null,
    { action: "charge", amount: "-5", currency_code: "USD" },
    { action: "charge", amount: "1850", currency_code: "usd" },
    { action: "refund", amount: "1850", currency_code: "USD" },
  ]) {
    answer(200, { data: { update_summary: result ? { result } : null } });
    await assert.rejects(previewChange(config, "sub_1", "pro", "yearly"), /did not return a price/);
  }
});

function sequence(responses: Array<{ status: number; data: unknown }>) {
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    sent.push({
      url,
      method: String(init.method),
      headers: init.headers as Record<string, string>,
      body: init.body ? JSON.parse(String(init.body)) : undefined,
    });
    const next = responses.shift();
    assert.ok(next, "unexpected provider request");
    return new Response(JSON.stringify({ data: next.data }), { status: next.status });
  }) as typeof fetch;
  return sent;
}

const resource = (id: string, status: string, user = "owner") => ({
  id,
  status,
  custom_data: { user_id: user },
});

test("new checkout carries a durable operation ID for ambiguous-payment reconciliation", async () => {
  const sent = answer(201, { data: { id: "txn", checkout: { url: "https://example.test/pay" } } });
  await createCheckout(config, {
    userId: "owner",
    plan: "pro",
    period: "monthly",
    customerId: null,
    operationId: "claim",
  });
  assert.deepEqual((sent[0]!.body as { custom_data: unknown }).custom_data, {
    user_id: "owner",
    aperture_operation_id: "claim",
  });
});

test("a checkout's live owner and subscription are checked before reuse or cancellation", async () => {
  answer(200, {
    data: { ...resource("txn", "completed"), subscription_id: "sub", checkout: null },
  });
  assert.deepEqual(await ownedCheckoutState(config, "txn", "owner"), {
    status: "completed",
    subscriptionId: "sub",
    url: null,
  });
  const wrong = sequence([{ status: 200, data: resource("txn", "ready", "other") }]);
  await assert.rejects(cancelOwnedCheckout(config, "txn", "owner"), /could not verify/);
  assert.deepEqual(
    wrong.map((r) => r.method),
    ["GET"],
  );
  const sent = sequence([
    { status: 200, data: resource("txn", "ready") },
    { status: 200, data: resource("txn", "canceled") },
  ]);
  await cancelOwnedCheckout(config, "txn", "owner");
  assert.deepEqual(
    sent.map((r) => r.method),
    ["GET", "PATCH"],
  );
  assert.deepEqual(sent[1]!.body, { status: "canceled" });
  const paid = sequence([{ status: 200, data: resource("txn", "paid") }]);
  await assert.rejects(cancelOwnedCheckout(config, "txn", "owner"), /no longer open/);
  assert.equal(paid.length, 1);
});

test("late subscription cancellation is idempotent and verifies exact ownership", async () => {
  for (const status of ["active", "trialing", "past_due", "paused"]) {
    const sent = sequence([
      { status: 200, data: resource("sub", status) },
      { status: 200, data: resource("sub", "canceled") },
    ]);
    await cancelOwnedSubscription(config, "sub", "owner");
    assert.deepEqual(
      sent.map((r) => r.method),
      ["GET", "POST"],
    );
    assert.deepEqual(sent[1]!.body, { effective_from: "immediately" });
  }
  const replay = sequence([{ status: 200, data: resource("sub", "canceled") }]);
  await cancelOwnedSubscription(config, "sub", "owner");
  assert.equal(replay.length, 1, "duplicate delivery does not try to cancel again");
  const wrong = sequence([{ status: 200, data: resource("sub", "active", "other") }]);
  await assert.rejects(cancelOwnedSubscription(config, "sub", "owner"), /could not verify/);
  assert.equal(wrong.length, 1);
});

test("ambiguous cancel responses require a fresh provider confirmation, never a success guess", async () => {
  const warn = console.error;
  console.error = () => {};
  try {
    for (const final of ["canceled", "active"]) {
      const sent = sequence([
        { status: 200, data: resource("sub", "active") },
        { status: 503, data: null },
        { status: 200, data: resource("sub", final) },
      ]);
      const result = cancelOwnedSubscription(config, "sub", "owner");
      if (final === "canceled") await result;
      else await assert.rejects(result, /did not confirm/);
      assert.deepEqual(
        sent.map((r) => r.method),
        ["GET", "POST", "GET"],
      );
    }
  } finally {
    console.error = warn;
  }
});

test("a delayed plan-change webhook cannot authorize another mutation to the already-current price", async () => {
  const same = sequence([
    { status: 200, data: { ...resource("sub", "active"), items: [{ price: { id: "pri_pm" } }] } },
  ]);
  await assert.rejects(
    assertOwnedPlanChange(config, "sub", "owner", "pro", "monthly"),
    /already on that plan/,
  );
  assert.equal(same.length, 1);
  const valid = sequence([
    { status: 200, data: { ...resource("sub", "active"), items: [{ price: { id: "pri_pm" } }] } },
  ]);
  await assertOwnedPlanChange(config, "sub", "owner", "team", "yearly");
  assert.equal(valid.length, 1);
  sequence([
    { status: 200, data: { ...resource("sub", "past_due"), items: [{ price: { id: "pri_pm" } }] } },
  ]);
  await assert.rejects(
    assertOwnedPlanChange(config, "sub", "owner", "team", "yearly"),
    /not available/,
  );
});

test("a founding checkout sends a scoped recurring USD discount to Paddle", async () => {
  const sent = answer(201, {
    data: { id: "txn_1", checkout: { url: "https://example.test/pay" } },
  });
  const offer = foundingOffer("team", "monthly", "pri_tm")!;
  await createCheckout(config, {
    userId: "user_1",
    plan: "team",
    period: "monthly",
    customerId: null,
    offer,
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0]?.body, {
    items: [{ price_id: "pri_tm", quantity: 1 }],
    custom_data: { user_id: "user_1" },
    collection_mode: "automatic",
    currency_code: "USD",
    discount: offer.discount,
  });
});
