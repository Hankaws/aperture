import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { matchesPolarTax, teamCheckoutSeats, validTeamQuote } from "./team-checkout.server.ts";
import { planById } from "./plans.ts";
import type { PaidPlan, SubscriptionChange } from "./subscription.ts";

// Sandbox only. Never route customer traffic here or use a sandbox event for access.
const id = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]+$/);
const settings = z.object({
  POLAR_ENVIRONMENT: z.literal("sandbox"),
  POLAR_ACCESS_TOKEN: z.string().trim().min(1),
  POLAR_PRODUCT_PRO: id,
  POLAR_PRODUCT_TEAM: id,
  POLAR_DISCOUNT_PRO: id.optional(),
  POLAR_DISCOUNT_TEAM: id.optional(),
});
const identity = z.object({ id, external_customer_id: id, status: z.string() });
const session = identity.extend({
  url: z.string().url(),
  expires_at: z.string(),
  product_id: id,
  discount_id: id.nullable(),
  allow_trial: z.literal(false),
  trial_end: z.null().optional(),
  allow_discount_codes: z.literal(false),
  amount: z.number(),
  discount_amount: z.number(),
  net_amount: z.number(),
  currency: z.literal("usd"),
  product: z.object({
    id,
    is_archived: z.literal(false),
    is_recurring: z.literal(true),
    recurring_interval: z.literal("month"),
    recurring_interval_count: z.literal(1),
  }),
  product_price: z.unknown(),
  products: z.array(z.object({ id })).length(1),
});
const fixedPrice = z.object({
  product_id: id,
  amount_type: z.literal("fixed"),
  price_currency: z.literal("usd"),
  price_amount: z.number(),
});
const discountSchema = z.object({
  id,
  type: z.literal("fixed"),
  duration: z.literal("repeating"),
  duration_in_months: z.number(),
  amounts: z.object({ usd: z.number() }).nullish(),
  amount: z.number().nullish(),
  currency: z.string().nullish(),
  products: z.array(z.object({ id })).length(1),
});

export function polarSandbox(env: Record<string, string | undefined>, send: typeof fetch = fetch) {
  const parsed = settings.safeParse(env);
  if (!parsed.success) throw new Error("Missing or invalid Polar sandbox settings.");
  const cfg = parsed.data;
  if (
    cfg.POLAR_PRODUCT_PRO === cfg.POLAR_PRODUCT_TEAM ||
    Boolean(cfg.POLAR_DISCOUNT_PRO) !== Boolean(cfg.POLAR_DISCOUNT_TEAM) ||
    (cfg.POLAR_DISCOUNT_PRO && cfg.POLAR_DISCOUNT_PRO === cfg.POLAR_DISCOUNT_TEAM)
  )
    throw new Error("Use distinct Polar products and discounts.");
  async function request(path: string, body?: unknown): Promise<unknown> {
    const response = await send("https://sandbox-api.polar.sh/v1/" + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: "Bearer " + cfg.POLAR_ACCESS_TOKEN,
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw new Error("Polar sandbox request failed (" + response.status + ").");
    return response.json();
  }
  function terms(plan: PaidPlan) {
    const product = plan === "pro" ? cfg.POLAR_PRODUCT_PRO : cfg.POLAR_PRODUCT_TEAM;
    const discount = plan === "pro" ? cfg.POLAR_DISCOUNT_PRO : cfg.POLAR_DISCOUNT_TEAM;
    const offer = planById(plan);
    if (!discount) {
      if (offer.id !== plan || offer.monthly !== (plan === "pro" ? 12 : 29))
        throw new Error("Unexpected monthly list price.");
      return { product, discount: null, list: offer.monthly * 100, saving: 0, months: 0 };
    }
    if (
      offer.id !== plan ||
      offer.foundingLimit !== 50 ||
      offer.foundingLockMonths !== 12 ||
      !offer.foundingMonthly ||
      offer.foundingMonthly <= 0 ||
      offer.foundingMonthly >= offer.monthly
    )
      throw new Error("Missing founding terms.");
    return {
      product,
      discount,
      list: Math.round(offer.monthly * 100),
      saving: Math.round((offer.monthly - offer.foundingMonthly) * 100),
      months: offer.foundingLockMonths,
    };
  }
  async function catalog(plan: PaidPlan) {
    const t = terms(plan);
    if (!t.discount) return t;
    const result = discountSchema.safeParse(await request("discounts/" + t.discount));
    if (!result.success) throw new Error("Invalid Polar founding discount.");
    const d = result.data;
    if (
      d.id !== t.discount ||
      d.products[0]?.id !== t.product ||
      d.duration_in_months !== t.months ||
      (d.amounts ? d.amounts.usd : d.currency === "usd" ? d.amount : null) !== t.saving
    )
      throw new Error("Polar discount does not match founding terms.");
    return t;
  }
  // Legacy founding-discount fixtures use fixed prices. The launch probe uses seats.
  function teamList(t: ReturnType<typeof terms>) {
    return t.product === cfg.POLAR_PRODUCT_TEAM && !t.discount;
  }
  function verify(raw: unknown, owner: string, t: ReturnType<typeof terms>) {
    const result = session.safeParse(raw);
    if (!result.success) throw new Error("Incomplete Polar checkout.");
    const s = result.data;
    const url = new URL(s.url);
    const seated = teamList(t);
    const total = seated ? teamCheckoutSeats.seats * t.list : t.list;
    const price = fixedPrice.safeParse(s.product_price);
    const priceMatches = seated
      ? validTeamQuote(raw, t.product)
      : price.success && price.data.product_id === t.product && price.data.price_amount === t.list;
    if (
      s.external_customer_id !== owner ||
      s.status !== "open" ||
      !(Date.parse(s.expires_at) > Date.now()) ||
      url.origin !== "https://sandbox.polar.sh" ||
      url.username ||
      url.password ||
      s.product_id !== t.product ||
      s.products[0]?.id !== t.product ||
      s.product.id !== t.product ||
      !priceMatches ||
      s.discount_id !== t.discount ||
      s.amount !== total ||
      s.discount_amount !== t.saving ||
      (!seated && !matchesPolarTax(raw, total - t.saving))
    )
      throw new Error("Unexpected Polar checkout owner, state or terms.");
    return { id: s.id, url: s.url, expiresAt: s.expires_at, netCents: s.net_amount };
  }
  return {
    async subscriptionEvent(
      headers: Headers,
      raw: string,
      expected: {
        userId: string;
        checkoutId: string;
        plan: PaidPlan;
        subscriptionId?: string;
        customerId?: string;
      },
      recorded?: (delivery: string) => Promise<boolean>,
    ) {
      const delivery = verifiedDelivery(headers, raw, env.POLAR_WEBHOOK_SECRET);
      const event = z.object({ type: z.string(), data: z.unknown() }).parse(JSON.parse(raw));
      if (!event.type.startsWith("subscription.")) return null;
      const ref = z
        .object({ id, checkout_id: id, customer_id: id, product_id: id })
        .parse(event.data);
      const product = terms(expected.plan).product;
      if (
        ref.checkout_id !== expected.checkoutId ||
        ref.product_id !== product ||
        (expected.subscriptionId !== undefined && ref.id !== expected.subscriptionId) ||
        (expected.customerId !== undefined && ref.customer_id !== expected.customerId)
      )
        throw new Error("Unexpected subscription.");
      // Only a signed delivery matching the expected subscription can use a local receipt.
      if (recorded && (await recorded(delivery))) return { delivery, duplicate: true as const };
      // A delayed delivery must never reinstate an already revoked subscription.
      const result = subscription.safeParse(await request("subscriptions/" + ref.id));
      if (!result.success) throw new Error("Unsupported Polar subscription.");
      const s = result.data;
      if (
        s.id !== ref.id ||
        s.checkout_id !== expected.checkoutId ||
        s.product_id !== product ||
        s.customer_id !== ref.customer_id ||
        s.customer.id !== s.customer_id ||
        s.customer.external_id !== expected.userId
      )
        throw new Error("Polar subscription ownership mismatch.");
      const ended = s.status === "canceled" || s.status === "unpaid";
      if (!ended && !s.current_period_end) throw new Error("Missing subscription period.");
      const change: SubscriptionChange = {
        userId: expected.userId,
        customerId: s.customer_id,
        subscriptionId: s.id,
        plan: expected.plan,
        period: "monthly",
        status: s.status,
        periodEnd: s.current_period_end,
        cancelAt: !ended && s.cancel_at_period_end ? s.current_period_end : null,
        occurredAt: s.modified_at ?? s.created_at,
      };
      return { delivery, change, duplicate: false as const };
    },
    async portal(userId: string, customerId: string) {
      const result = z
        .object({
          customer: z.object({ id, external_id: id }),
          customer_portal_url: z.string().url(),
        })
        .safeParse(await request("customer-sessions/", { external_customer_id: id.parse(userId) }));
      if (
        !result.success ||
        result.data.customer.id !== customerId ||
        result.data.customer.external_id !== userId
      )
        throw new Error("Polar customer mismatch.");
      const url = new URL(result.data.customer_portal_url);
      if (url.origin !== "https://sandbox.polar.sh" || url.username || url.password)
        throw new Error("Unexpected portal URL.");
      return url.href;
    },
    async create(plan: PaidPlan, userId: string, operationId: string) {
      const owner = id.parse(userId);
      const t = await catalog(plan);
      const raw = await request("checkouts/", {
        products: [t.product],
        ...(teamList(t) ? teamCheckoutSeats : {}),
        external_customer_id: owner,
        metadata: { operation_id: id.parse(operationId) },
        ...(t.discount ? { discount_id: t.discount } : {}),
        allow_discount_codes: false,
        allow_trial: false,
      });
      return verify(raw, owner, t);
    },
    async inspect(plan: PaidPlan, userId: string, checkoutId: string) {
      const key = id.parse(checkoutId);
      const raw = await request("checkouts/" + key);
      const result = identity.safeParse(raw);
      if (!result.success || result.data.id !== key || result.data.external_customer_id !== userId)
        throw new Error("Unverified Polar checkout.");
      // A local timeout, failed attempt or an in-flight payment never frees a place.
      if (result.data.status === "expired") return { state: "expired" } as const;
      if (result.data.status !== "open") return { state: "wait" } as const;
      return { state: "open", ...verify(raw, userId, await catalog(plan)) } as const;
    },
  };
}

const date = z.string().datetime({ offset: true });
const subscription = z.object({
  id,
  checkout_id: id,
  customer_id: id,
  customer: z.object({ id, external_id: id }),
  product_id: id,
  recurring_interval: z.literal("month"),
  recurring_interval_count: z.literal(1),
  status: z.enum(["active", "past_due", "canceled", "unpaid"]),
  current_period_end: date.nullable(),
  cancel_at_period_end: z.boolean(),
  created_at: date,
  modified_at: date.nullable(),
});

// Standard Webhooks endpoints only. Verify the exact body before parsing JSON.
function verifiedDelivery(headers: Headers, raw: string, secret: string | undefined) {
  const delivery = headers.get("webhook-id");
  const stamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  const encoded = secret?.match(/^whsec_([A-Za-z0-9+/]+={0,2})$/)?.[1];
  if (
    !delivery ||
    !stamp ||
    !/^\d+$/.test(stamp) ||
    Math.abs(Math.floor(Date.now() / 1000) - Number(stamp)) > 300 ||
    !signatures ||
    !encoded ||
    Buffer.byteLength(raw) > 1000000
  )
    throw new Error("Invalid Polar delivery.");
  const key = Buffer.from(encoded, "base64");
  if (key.length < 16) throw new Error("Invalid Polar secret.");
  const mac = createHmac("sha256", key)
    .update(delivery + "." + stamp + "." + raw)
    .digest("base64");
  const expected = Buffer.from("v1," + mac);
  if (
    !signatures.split(" ").some((part) => {
      const candidate = Buffer.from(part);
      return candidate.length === expected.length && timingSafeEqual(candidate, expected);
    })
  )
    throw new Error("Invalid Polar signature.");
  return delivery;
}
