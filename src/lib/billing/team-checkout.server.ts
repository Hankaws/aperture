import { z } from "zod";
import { planById } from "./plans.ts";
import { TEAM_ORG_MIN_SEATS } from "./team-org.server.ts";

export const teamCheckoutSeats = {
  seats: TEAM_ORG_MIN_SEATS,
  min_seats: TEAM_ORG_MIN_SEATS,
};

const centsField = z.number().int().nonnegative();
const breakdown = z.object({
  net_amount: centsField.positive(),
  tax_behavior: z.enum(["inclusive", "exclusive"]).nullish(),
  tax_amount: centsField.nullish(),
  total_amount: centsField.optional(),
});

// Polar may not know the customer's tax jurisdiction when the link is created.
export function matchesPolarTax(raw: unknown, expectedCents: number): boolean {
  const parsed = breakdown.safeParse(raw);
  if (!parsed.success) return false;
  const {
    net_amount: net,
    tax_behavior: behavior,
    tax_amount: tax,
    total_amount: total,
  } = parsed.data;
  if (behavior === "inclusive" && tax != null) {
    return total === expectedCents && net + tax === total;
  }
  if (tax && !behavior) return false;
  return net === expectedCents && (total === undefined ? !tax : total === net + (tax ?? 0));
}

// Verify the initial quote before exposing a hosted URL.
export function validTeamQuote(raw: unknown, productId: string): boolean {
  const cents = TEAM_ORG_MIN_SEATS * planById("team").monthly * 100;
  return (
    matchesPolarTax(raw, cents) &&
    z
      .object({
        seats: z.literal(TEAM_ORG_MIN_SEATS),
        min_seats: z.literal(TEAM_ORG_MIN_SEATS),
        amount: z.literal(cents),

        currency: z.literal("usd"),
        discount_amount: z.literal(0),
        allow_discount_codes: z.literal(false),
        allow_trial: z.literal(false),
        product_id: z.literal(productId),
        products: z.array(z.object({ id: z.literal(productId) })).length(1),
        product: z.object({
          id: z.literal(productId),
          is_recurring: z.literal(true),
          recurring_interval: z.literal("month"),
          recurring_interval_count: z.literal(1),
        }),
      })
      .safeParse(raw).success
  );
}
