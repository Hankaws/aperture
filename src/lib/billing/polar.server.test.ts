import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { polarPreview } from "./polar-preview.server.ts";
import { createHmac } from "node:crypto";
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

const key = Buffer.alloc(32, 7);
const config = { ...env, POLAR_WEBHOOK_SECRET: "whsec_" + key.toString("base64") };
const expected = { plan: "pro" as const, userId: "owner", checkoutId: "c" };
const ref = { id: "sub", checkout_id: "c", customer_id: "cust", product_id: "pro" };
const raw = JSON.stringify({ type: "subscription.active", data: ref });
const customer = { id: "cust", external_id: "owner" };
const record = {
  ...ref,
  customer,
  recurring_interval: "month",
  recurring_interval_count: 1,
  status: "active",
  current_period_end: "2030-02-01T00:00:00Z",
  cancel_at_period_end: false,
  created_at: "2029-12-01T00:00:00Z",
  modified_at: "2030-01-01T00:00:00Z",
};
function signed(body = raw, age = 0, delivery = "evt") {
  const stamp = String(Math.floor(Date.now() / 1000) - age);
  const signature = createHmac("sha256", key)
    .update(delivery + "." + stamp + "." + body)
    .digest("base64");
  return new Headers({
    "webhook-id": delivery,
    "webhook-timestamp": stamp,
    "webhook-signature": "v1,old v1," + signature,
  });
}
test("rejects stale, future, missing and altered deliveries before provider lookup", async () => {
  let calls = 0;
  const api = polarSandbox(config, async () => {
    calls++;
    return Response.json(record);
  });
  for (const headers of [new Headers(), signed(raw, 310), signed(raw, -310), signed(raw + " ")]) {
    await assert.rejects(api.subscriptionEvent(headers, raw, expected), /Invalid Polar/);
  }
  const other = JSON.stringify({ type: "order.created", data: {} });
  assert.equal(await api.subscriptionEvent(signed(other), other, expected), null);
  assert.equal(calls, 0);
});
test("uses the current subscription even for a delayed activation", async () => {
  for (const status of ["active", "past_due", "canceled", "unpaid"]) {
    const api = polarSandbox(config, async (url) => {
      assert.equal(String(url), "https://sandbox-api.polar.sh/v1/subscriptions/sub");
      return Response.json({ ...record, status, cancel_at_period_end: true });
    });
    const result = await api.subscriptionEvent(signed(), raw, expected);
    assert.equal(result?.delivery, "evt");
    assert.ok(result && !result.duplicate);
    assert.equal(result.change.status, status);
    assert.equal(result.change.occurredAt, record.modified_at);
    assert.equal(
      result.change.cancelAt,
      ["active", "past_due"].includes(status) ? record.current_period_end : null,
    );
  }
});
test("requires matching checkout, customer, product, and monthly subscription", async () => {
  for (const patch of [
    { customer: { ...customer, external_id: "someone" } },
    { product_id: "team" },
    { checkout_id: "other" },
    { customer_id: "other" },
    { recurring_interval: "year" },
    { current_period_end: null },
    { status: "unknown" },
  ]) {
    const api = polarSandbox(config, async () => Response.json({ ...record, ...patch }));
    await assert.rejects(api.subscriptionEvent(signed(), raw, expected));
  }
  const api = polarSandbox(config, async () => Response.json(record));
  await assert.rejects(
    api.subscriptionEvent(signed(), raw, { ...expected, subscriptionId: "other" }),
  );
});
test("only returns a sandbox portal for the stored customer", async () => {
  const url = "https://sandbox.polar.sh/portal";
  const portal = (link: string) =>
    polarSandbox(config, async (_, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)), { external_customer_id: "owner" });
      return Response.json({ customer, customer_portal_url: link });
    });
  assert.equal(await portal(url).portal("owner", "cust"), url);
  await assert.rejects(portal(url).portal("owner", "another"));
  await assert.rejects(portal("https://sandbox.polar.sh.example.org").portal("owner", "cust"));
});

test("sandbox applies signed deliveries atomically and projects the account plan", async () => {
  const db = new PGlite();
  try {
    let current = { ...record };
    const account = { ...expected, customerId: "cust", subscriptionId: "sub" };
    const preview = await polarPreview(
      db,
      polarSandbox(config, async () => Response.json(current)),
    );
    const send = (delivery: string) => preview.receive(signed(raw, 0, delivery), raw, account);
    const plan = (day: string) => preview.plan("owner", Date.parse(day + "T00:00:00Z"));
    await assert.rejects(preview.receive(new Headers(), raw, account));
    assert.equal(await plan("2030-01-02"), "hobby");
    assert.deepEqual((await Promise.all([send("a"), send("a")])).sort(), ["applied", "duplicate"]);
    assert.equal(await plan("2030-01-02"), "pro");
    assert.equal(await preview.plan("another"), "hobby");
    current = { ...record, cancel_at_period_end: true, modified_at: "2030-01-02T00:00:00.000002Z" };
    assert.equal(await send("scheduled"), "applied");
    assert.equal(await plan("2030-01-31"), "pro");
    assert.equal(await plan("2030-02-01"), "hobby");
    current = { ...record, modified_at: "2030-01-02T00:00:00.000001Z" };
    assert.equal(await send("late"), "stale");
    current = { ...record, status: "past_due", modified_at: "2030-01-03T00:00:00Z" };
    await send("past");
    current.modified_at = "2030-01-09T00:00:00Z";
    await send("reminder");
    assert.equal(await plan("2030-01-11"), "hobby");
    current = { ...record, modified_at: "2030-01-12T00:00:00Z" };
    assert.equal(await send("paid"), "applied");
    assert.equal(await plan("2030-01-13"), "pro");
    current.status = "canceled";
    assert.equal(await send("cancel"), "applied");
    current.status = "active";
    assert.equal(await send("tie"), "stale");
    assert.equal(await plan("2030-01-13"), "hobby");
    await db.exec(
      "alter table polar_preview.polar_access add constraint no_active check(status <> 'active')",
    );
    current.modified_at = "2030-01-14T00:00:00Z";
    await assert.rejects(send("retry"), /no_active/);
    await db.exec("alter table polar_preview.polar_access drop constraint no_active");
    assert.equal(await send("retry"), "applied");
  } finally {
    await db.close();
  }
});

test("a verified delivery remains recorded across sandbox restarts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "polar-preview-"));
  const account = { ...expected, customerId: "cust", subscriptionId: "sub" };
  let reads = 0;
  const api = polarSandbox(config, async () => {
    if (++reads > 1) throw new Error("Provider offline");
    return Response.json(record);
  });
  try {
    for (const outcome of ["applied", "duplicate"]) {
      const db = new PGlite(dir);
      try {
        const preview = await polarPreview(db, api);
        assert.equal(await preview.receive(signed(), raw, account), outcome);
        assert.equal(reads, 1);
        await assert.rejects(preview.receive(signed(), raw + " ", account), /signature/);
        await assert.rejects(
          preview.receive(signed(), raw, { ...account, userId: "other" }),
          /Conflicting/,
        );
        await assert.rejects(
          preview.receive(signed(), raw, { ...account, subscriptionId: "other" }),
          /Unexpected/,
        );
        assert.equal(reads, 1);
        assert.equal(await preview.plan("owner", Date.parse("2030-01-02")), "pro");
        const rows = await db.query("select delivery from polar_preview.polar_deliveries");
        assert.deepEqual(rows.rows, [{ delivery: "evt" }]);
      } finally {
        await db.close();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("legacy receipts still require provider verification and never reapply", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create schema polar_preview; create table polar_preview.polar_deliveries(delivery text primary key); insert into polar_preview.polar_deliveries values ('evt')",
    );
    let reads = 0;
    const api = polarSandbox(config, async () => {
      reads++;
      return Response.json(record);
    });
    const preview = await polarPreview(db, api);
    assert.equal(
      await preview.receive(signed(), raw, {
        ...expected,
        customerId: "cust",
        subscriptionId: "sub",
      }),
      "duplicate",
    );
    assert.equal(reads, 1);
    assert.equal(await preview.plan("owner"), "hobby");
  } finally {
    await db.close();
  }
});

for (const plan of ["pro", "team"] as const) {
  test("validates monthly list price without a discount for " + plan, async () => {
    const settings = { ...env, POLAR_DISCOUNT_PRO: undefined, POLAR_DISCOUNT_TEAM: undefined };
    const { checkout } = fixtures(plan);
    const cents = plan === "pro" ? 1200 : 5800;
    const full = {
      ...checkout,
      discount_id: null,
      discount_amount: 0,
      amount: cents,
      net_amount: cents,
      ...(plan === "team" ? { seats: 2, min_seats: 2, product_price: null } : {}),
    };
    const api = polarSandbox(settings, async (url, init) => {
      assert.ok(String(url).startsWith("https://sandbox-api.polar.sh/v1/checkouts/"));
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        assert.ok(!("discount_id" in body));
        assert.equal(body.seats, plan === "team" ? 2 : undefined);
        assert.equal(body.min_seats, plan === "team" ? 2 : undefined);
      }
      return Response.json(full);
    });
    assert.equal((await api.create(plan, "owner", "op")).netCents, cents);
    const read = await api.inspect(plan, "owner", "c");
    assert.equal(read.state === "open" && read.netCents, cents);
    const inclusive = {
      ...full,
      tax_behavior: "inclusive",
      tax_amount: cents / 5,
      net_amount: (cents * 4) / 5,
      total_amount: cents,
    };
    const taxed = polarSandbox(settings, async () => Response.json(inclusive));
    assert.equal((await taxed.create(plan, "owner", "op")).netCents, inclusive.net_amount);
    const verified = await taxed.inspect(plan, "owner", "c");
    assert.equal(verified.state === "open" && verified.netCents, inclusive.net_amount);
    for (const bad of [
      { ...inclusive, total_amount: cents + 1 },
      { ...inclusive, tax_amount: 0 },
      checkout,
      { ...full, product: { ...full.product, recurring_interval: "year" } },
      { ...full, net_amount: cents - 1 },
      ...(plan === "team"
        ? [
            { ...full, seats: 1, amount: 2900, net_amount: 2900 },
            { ...full, min_seats: 1 },
          ]
        : []),
    ]) {
      const invalid = polarSandbox(settings, async () => Response.json(bad));
      await assert.rejects(invalid.create(plan, "owner", "op"));
      await assert.rejects(invalid.inspect(plan, "owner", "c"));
    }
    assert.throws(() => polarSandbox({ ...settings, POLAR_DISCOUNT_PRO: "only-one" }));
  });
}
