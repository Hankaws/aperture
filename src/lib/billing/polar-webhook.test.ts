import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import {
  parsePolarSubscriptionEvent,
  planForPolarProduct,
  polarApiBase,
  polarBillingConfig,
  polarOrigin,
  polarWebhookDecision,
  verifyPolarWebhookSignature,
} from "./polar-webhook.ts";
import { effectivePlan } from "./subscription.ts";

const RAW_KEY = Buffer.from("0123456789abcdef0123456789abcdef");
const SECRET = "whsec_" + RAW_KEY.toString("base64");

function baseEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    POLAR_ENVIRONMENT: "sandbox",
    POLAR_ACCESS_TOKEN: "polar_oat_123",
    POLAR_WEBHOOK_SECRET: SECRET,
    POLAR_PRODUCT_PRO: "prod_pro",
    POLAR_PRODUCT_TEAM: "prod_team",
    POLAR_DISCOUNT_PRO: "disc_pro",
    POLAR_DISCOUNT_TEAM: "disc_team",
    ...extra,
  };
}

function sign(deliveryId: string, timestamp: number, body: string, key = RAW_KEY): Headers {
  const sig = createHmac("sha256", key)
    .update(`${deliveryId}.${timestamp}.${body}`)
    .digest("base64");
  return new Headers({
    "webhook-id": deliveryId,
    "webhook-timestamp": String(timestamp),
    "webhook-signature": `v1,${sig}`,
  });
}

describe("polarBillingConfig", () => {
  it("parses valid sandbox and production configurations", () => {
    const sandbox = polarBillingConfig(baseEnv());
    assert.ok(sandbox);
    assert.equal(sandbox.environment, "sandbox");
    assert.equal(polarApiBase(sandbox.environment), "https://sandbox-api.polar.sh/v1/");
    assert.equal(polarOrigin(sandbox.environment), "https://sandbox.polar.sh");
    assert.equal(planForPolarProduct(sandbox, "prod_pro"), "pro");
    assert.equal(planForPolarProduct(sandbox, "prod_team"), "team");
    assert.equal(planForPolarProduct(sandbox, "prod_other"), null);

    const prod = polarBillingConfig(baseEnv({ POLAR_ENVIRONMENT: "production" }));
    assert.ok(prod);
    assert.equal(polarApiBase(prod.environment), "https://api.polar.sh/v1/");
    assert.equal(polarOrigin(prod.environment), "https://polar.sh");
  });

  it("fails closed on missing fields, duplicate products, or malformed secret", () => {
    assert.equal(polarBillingConfig({}), null);
    assert.equal(polarBillingConfig(baseEnv({ POLAR_PRODUCT_TEAM: "prod_pro" })), null);
    assert.equal(polarBillingConfig(baseEnv({ POLAR_DISCOUNT_TEAM: "disc_pro" })), null);
    assert.equal(polarBillingConfig(baseEnv({ POLAR_WEBHOOK_SECRET: "not-whsec" })), null);
    assert.equal(
      polarBillingConfig(
        baseEnv({ POLAR_WEBHOOK_SECRET: "whsec_" + Buffer.from("short").toString("base64") }),
      ),
      null,
    );
  });
});

describe("verifyPolarWebhookSignature", () => {
  const now = 1_760_000_000;
  const body = JSON.stringify({ type: "subscription.active", data: { id: "sub_1" } });

  it("accepts a valid Standard Webhooks signature and multi-signature headers", () => {
    const headers = sign("msg_1", now - 10, body);
    const ok = verifyPolarWebhookSignature(headers, body, SECRET, now);
    assert.deepEqual(ok, { ok: true, deliveryId: "msg_1", timestamp: now - 10 });

    const multi = new Headers(headers);
    multi.set("webhook-signature", `v1,AAAA ${headers.get("webhook-signature")}`);
    assert.equal(verifyPolarWebhookSignature(multi, body, SECRET, now).ok, true);
  });

  it("rejects tampered body, expired/future timestamps, missing headers, and bad secrets", () => {
    const headers = sign("msg_2", now, body);
    assert.deepEqual(verifyPolarWebhookSignature(headers, body + " ", SECRET, now), {
      ok: false,
      reason: "invalid_signature",
    });
    assert.deepEqual(
      verifyPolarWebhookSignature(sign("msg_old", now - 301, body), body, SECRET, now),
      {
        ok: false,
        reason: "timestamp_out_of_window",
      },
    );
    assert.deepEqual(
      verifyPolarWebhookSignature(sign("msg_fut", now + 301, body), body, SECRET, now),
      {
        ok: false,
        reason: "timestamp_out_of_window",
      },
    );
    assert.deepEqual(verifyPolarWebhookSignature(new Headers(), body, SECRET, now), {
      ok: false,
      reason: "missing_headers",
    });
    assert.deepEqual(verifyPolarWebhookSignature(headers, body, "bad", now), {
      ok: false,
      reason: "invalid_secret",
    });
  });
});

describe("parsePolarSubscriptionEvent and webhookAction composition", () => {
  const config = polarBillingConfig(baseEnv())!;

  it("normalizes an active Polar subscription event and grants the paid plan", () => {
    const payload = JSON.stringify({
      type: "subscription.active",
      data: {
        id: "sub_polar_1",
        customer_id: "cust_polar_1",
        product_id: "prod_pro",
        status: "active",
        recurring_interval: "month",
        current_period_end: "2027-01-25T00:00:00Z",
        cancel_at_period_end: false,
        created_at: "2026-12-25T10:00:00Z",
        modified_at: "2026-12-25T10:01:00Z",
        customer: { id: "cust_polar_1", external_id: "user_abc" },
      },
    });
    const parsed = parsePolarSubscriptionEvent(payload, config);
    assert.equal(parsed.kind, "change");
    assert.equal(parsed.change.userId, "user_abc");
    assert.equal(parsed.change.plan, "pro");
    assert.equal(parsed.change.period, "monthly");
    assert.equal(parsed.change.status, "active");
    assert.equal(parsed.change.cancelAt, null);

    const decision = polarWebhookDecision({ plan: "hobby" }, parsed.change);
    assert.equal(decision, "apply");
    assert.equal(
      effectivePlan(
        {
          plan: parsed.change.plan,
          billing_subscription_id: parsed.change.subscriptionId,
          billing_status: parsed.change.status,
          billing_period_end: parsed.change.periodEnd,
          billing_cancel_at: parsed.change.cancelAt,
        },
        Date.parse("2026-12-26T00:00:00Z"),
      ),
      "pro",
    );
  });

  it("maps subscription.revoked to canceled and drops access to hobby", () => {
    const payload = JSON.stringify({
      type: "subscription.revoked",
      data: {
        id: "sub_polar_1",
        customer_id: "cust_polar_1",
        product_id: "prod_team",
        status: "revoked",
        recurring_interval: "year",
        current_period_end: null,
        cancel_at_period_end: false,
        canceled_at: "2026-12-26T12:00:00Z",
        created_at: "2026-12-25T10:00:00Z",
        modified_at: "2026-12-26T12:00:00Z",
        customer: { id: "cust_polar_1", external_id: "user_abc" },
      },
    });
    const parsed = parsePolarSubscriptionEvent(payload, config);
    assert.equal(parsed.kind, "change");
    assert.equal(parsed.change.status, "canceled");
    assert.equal(parsed.change.period, "yearly");
    assert.equal(
      effectivePlan({
        plan: parsed.change.plan,
        billing_subscription_id: parsed.change.subscriptionId,
        billing_status: parsed.change.status,
        billing_period_end: parsed.change.periodEnd,
        billing_cancel_at: parsed.change.cancelAt,
      }),
      "hobby",
    );
  });

  it("rejects non-subscription events, unknown products, missing owners, and visitor/anonymous IDs", () => {
    assert.deepEqual(
      parsePolarSubscriptionEvent(JSON.stringify({ type: "order.created", data: {} }), config),
      { kind: "ignored", reason: "non_subscription_event" },
    );

    const makeSub = (overrides: Record<string, unknown>) =>
      JSON.stringify({
        type: "subscription.updated",
        data: {
          id: "sub_2",
          customer_id: "cust_2",
          product_id: "prod_pro",
          status: "active",
          recurring_interval: "month",
          current_period_end: "2027-01-25T00:00:00Z",
          created_at: "2026-12-25T10:00:00Z",
          customer: { id: "cust_2", external_id: "user_2" },
          ...overrides,
        },
      });

    assert.deepEqual(parsePolarSubscriptionEvent(makeSub({ product_id: "prod_unknown" }), config), {
      kind: "ignored",
      reason: "unknown_product",
    });
    assert.deepEqual(
      parsePolarSubscriptionEvent(
        makeSub({ customer: { id: "cust_2", external_id: null } }),
        config,
      ),
      { kind: "ignored", reason: "missing_owner" },
    );
    assert.deepEqual(
      parsePolarSubscriptionEvent(
        makeSub({ customer: { id: "cust_2", external_id: "visitor:123" } }),
        config,
      ),
      { kind: "ignored", reason: "disallowed_owner" },
    );
    assert.deepEqual(
      parsePolarSubscriptionEvent(
        makeSub({ customer: { id: "cust_2", external_id: "dev-user" } }),
        config,
      ),
      { kind: "ignored", reason: "disallowed_owner" },
    );
  });

  const notice = (data: Record<string, unknown>, type = "subscription.updated") =>
    parsePolarSubscriptionEvent(
      JSON.stringify({
        type,
        timestamp: "2026-02-02T10:00:00Z",
        data: {
          id: "sub_1",
          customer_id: "cus_1",
          product_id: "prod_pro",
          status: "active",
          recurring_interval: "month",
          current_period_end: "2026-03-01T10:00:00Z",
          created_at: "2026-02-01T10:00:00Z",
          ...data,
        },
      }),
      config,
    );

  it("a subscription belongs to the account that started its checkout", () => {
    const owner = (data: Record<string, unknown>) => {
      const parsed = notice(data);
      return parsed.kind === "change" ? parsed.change.userId : parsed.reason;
    };
    // Polar knew the buyer's email address already, under another account's id.
    const customer = { id: "cus_1", external_id: "another_account" };
    assert.equal(owner({ customer, metadata: { aperture_user_id: "user_1" } }), "user_1");
    assert.equal(
      owner({ customer: { id: "cus_1", external_id: null }, metadata: { aperture_user_id: "u" } }),
      "u",
    );
    // Made in Polar's dashboard: only the customer says whose it is.
    for (const metadata of [undefined, {}, { aperture_user_id: " " }, { aperture_user_id: 7 }]) {
      assert.equal(owner({ customer, metadata }), "another_account");
    }
    assert.equal(
      owner({ customer, metadata: { aperture_user_id: "visitor:1" } }),
      "disallowed_owner",
    );
  });

  it("takes a status it does not know as it is, and gives no paid plan for it", () => {
    for (const status of ["paused", "trial_ended", "something_new"]) {
      const parsed = notice({ status, metadata: { aperture_user_id: "user_1" } });
      assert.ok(parsed.kind === "change", status);
      const { change } = parsed;
      assert.equal(change.status, status);
      assert.equal(
        effectivePlan(
          {
            plan: change.plan,
            billing_subscription_id: change.subscriptionId,
            billing_status: change.status,
            billing_period_end: change.periodEnd,
          },
          Date.parse("2026-02-03T10:00:00Z"),
        ),
        "hobby",
      );
    }
    assert.deepEqual(notice({ status: "<b>" }), { kind: "ignored", reason: "invalid_payload" });
  });

  it("detects stale deliveries and duplicate live subscriptions via polarWebhookDecision", () => {
    const existing = {
      plan: "pro",
      billing_subscription_id: "sub_live_1",
      billing_status: "active",
      billing_period_end: "2027-01-25T00:00:00Z",
      billing_event_at: "2026-12-25T12:00:00Z",
    };
    const stale = parsePolarSubscriptionEvent(
      JSON.stringify({
        type: "subscription.updated",
        data: {
          id: "sub_live_1",
          customer_id: "cust_1",
          product_id: "prod_pro",
          status: "active",
          recurring_interval: "month",
          current_period_end: "2027-01-25T00:00:00Z",
          created_at: "2026-12-25T10:00:00Z",
          modified_at: "2026-12-25T11:00:00Z",
          customer: { id: "cust_1", external_id: "user_1" },
        },
      }),
      config,
    );
    assert.equal(stale.kind, "change");
    assert.equal(
      polarWebhookDecision(existing, stale.change, Date.parse("2026-12-26T00:00:00Z")),
      "stale",
    );

    const duplicate = parsePolarSubscriptionEvent(
      JSON.stringify({
        type: "subscription.active",
        data: {
          id: "sub_live_2",
          customer_id: "cust_1",
          product_id: "prod_team",
          status: "active",
          recurring_interval: "month",
          current_period_end: "2027-01-25T00:00:00Z",
          created_at: "2026-12-25T12:05:00Z",
          modified_at: "2026-12-25T12:05:00Z",
          customer: { id: "cust_1", external_id: "user_1" },
        },
      }),
      config,
    );
    assert.equal(duplicate.kind, "change");
    assert.equal(
      polarWebhookDecision(existing, duplicate.change, Date.parse("2026-12-26T00:00:00Z")),
      "duplicate",
    );
  });
});
