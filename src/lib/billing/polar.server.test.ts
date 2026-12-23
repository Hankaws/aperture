import assert from "node:assert/strict";
import test from "node:test";
import { polarSandbox } from "./polar.server.ts";

const env = {
  POLAR_ENVIRONMENT: "sandbox",
  POLAR_ACCESS_TOKEN: "test",
  POLAR_PRODUCT_PRO: "pro",
  POLAR_PRODUCT_TEAM: "team",
  POLAR_DISCOUNT_PRO: "dpro",
  POLAR_DISCOUNT_TEAM: "dteam",
};
function fixtures(plan = "pro") {
  const amount = plan === "pro" ? 1200 : 2900;
  const saving = plan === "pro" ? 300 : 1000;
  const products = [{ id: plan }];
  const discount = {
    id: "d" + plan,
    products,
    type: "fixed",
    duration: "repeating",
    duration_in_months: 12,
    amounts: { usd: saving },
  };
  const checkout = {
    id: "c",
    external_customer_id: "owner",
    status: "open",
    url: "https://sandbox.polar.sh/checkout/c",
    expires_at: "2099-01-01T00:00:00Z",
    product_id: plan,
    products,
    discount_id: discount.id,
    amount,
    discount_amount: saving,
    net_amount: amount - saving,
    currency: "usd",
    allow_trial: false,
    allow_discount_codes: false,
    product: {
      id: plan,
      is_archived: false,
      is_recurring: true,
      recurring_interval: "month",
      recurring_interval_count: 1,
    },
    product_price: {
      product_id: plan,
      price_currency: "usd",
      amount_type: "fixed",
      price_amount: amount,
    },
  };
  return { checkout, discount };
}
function mock(checkout: unknown, discount: unknown = fixtures().discount) {
  return polarSandbox(env, async (url, options) => {
    assert.equal(options?.redirect, "error");
    assert.equal(new URL(String(url)).origin, "https://sandbox-api.polar.sh");
    if (String(url).includes("/discounts/")) return Response.json(discount);
    if (options?.method === "POST") {
      const body = JSON.parse(String(options.body));
      assert.equal(body.external_customer_id, "owner");
      assert.equal(body.allow_trial, false);
      assert.equal(body.allow_discount_codes, false);
      assert.equal(body.metadata.operation_id, "op");
      assert.equal(body.discount_id, "d" + body.products[0]);
    }
    return Response.json(checkout);
  });
}
test("sandbox rejects production and ambiguous identifiers", () => {
  assert.throws(() => polarSandbox({ ...env, POLAR_ENVIRONMENT: "production" }));
  assert.throws(() => polarSandbox({ ...env, POLAR_PRODUCT_TEAM: "pro" }));
});
for (const plan of ["pro", "team"] as const)
  test("creates and reads back " + plan + " founding checkout", async () => {
    const { checkout, discount } = fixtures(plan);
    const api = mock(checkout, discount);
    const created = await api.create(plan, "owner", "op");
    assert.equal(created.netCents, plan === "pro" ? 900 : 1900);
    assert.deepEqual(await api.inspect(plan, "owner", "c"), { state: "open", ...created });
  });
test("rejects wrong duration, product and amount before creating checkout", async () => {
  for (const patch of [
    { duration_in_months: 1 },
    { products: [] },
    { amounts: { usd: 1 } },
    { type: "percentage" },
  ]) {
    let calls = 0;
    const api = polarSandbox(env, async () => {
      calls++;
      return Response.json({ ...fixtures().discount, ...patch });
    });
    await assert.rejects(api.create("pro", "owner", "op"), /discount/);
    assert.equal(calls, 1);
  }
});
test("never returns a mismatched or expired checkout link", async () => {
  for (const patch of [
    { external_customer_id: "other" },
    { url: "https://sandbox.polar.sh.example.org" },
    { net_amount: 1200 },
    { discount_id: null },
    { allow_trial: true },
    { expires_at: "invalid" },
    { products: [{ id: "team" }] },
    { product_price: { amount_type: "metered" } },
  ]) {
    await assert.rejects(mock({ ...fixtures().checkout, ...patch }).create("pro", "owner", "op"));
  }
});
test("only confirmed expiry for the same owner and checkout permits release", async () => {
  for (const status of ["confirmed", "failed", "succeeded", "unknown", "expired"]) {
    const api = mock({ id: "c", external_customer_id: "owner", status });
    assert.equal(
      (await api.inspect("pro", "owner", "c")).state,
      status === "expired" ? "expired" : "wait",
    );
    await assert.rejects(api.inspect("pro", "other", "c"));
    await assert.rejects(api.inspect("pro", "owner", "other"));
  }
});
