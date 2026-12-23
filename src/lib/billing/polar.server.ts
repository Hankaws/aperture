import { z } from "zod";
import { foundingOffer } from "./founding.ts";
import type { PaidPlan } from "./subscription.ts";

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
  POLAR_DISCOUNT_PRO: id,
  POLAR_DISCOUNT_TEAM: id,
});
const identity = z.object({ id, external_customer_id: id, status: z.string() });
const session = identity.extend({
  url: z.string().url(),
  expires_at: z.string(),
  product_id: id,
  discount_id: id,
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
  product_price: z.object({
    product_id: id,
    amount_type: z.literal("fixed"),
    price_currency: z.literal("usd"),
    price_amount: z.number(),
  }),
  products: z.array(z.object({ id })).length(1),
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
    cfg.POLAR_DISCOUNT_PRO === cfg.POLAR_DISCOUNT_TEAM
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
    const offer = foundingOffer(plan, "monthly", product);
    if (!offer) throw new Error("Missing founding terms.");
    return {
      product,
      discount,
      list: Number(offer.listCents),
      saving: Number(offer.discount.amount),
      months: offer.discount.maximum_recurring_intervals,
    };
  }
  async function catalog(plan: PaidPlan) {
    const t = terms(plan);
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
  function verify(raw: unknown, owner: string, t: ReturnType<typeof terms>) {
    const result = session.safeParse(raw);
    if (!result.success) throw new Error("Incomplete Polar checkout.");
    const s = result.data;
    const url = new URL(s.url);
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
      s.product_price.product_id !== t.product ||
      s.product_price.price_amount !== t.list ||
      s.discount_id !== t.discount ||
      s.amount !== t.list ||
      s.discount_amount !== t.saving ||
      s.net_amount !== t.list - t.saving
    )
      throw new Error("Unexpected Polar checkout owner, state or terms.");
    return { id: s.id, url: s.url, expiresAt: s.expires_at, netCents: s.net_amount };
  }
  return {
    async create(plan: PaidPlan, userId: string, operationId: string) {
      const owner = id.parse(userId);
      const t = await catalog(plan);
      const raw = await request("checkouts/", {
        products: [t.product],
        external_customer_id: owner,
        metadata: { operation_id: id.parse(operationId) },
        discount_id: t.discount,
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
