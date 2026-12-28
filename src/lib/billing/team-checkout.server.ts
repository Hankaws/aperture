import { z } from "zod";
import { planById } from "./plans.ts";
import { TEAM_ORG_MIN_SEATS } from "./team-org.server.ts";

export const teamCheckoutSeats = {
  seats: TEAM_ORG_MIN_SEATS,
  min_seats: TEAM_ORG_MIN_SEATS,
};

// Verify the initial quote before exposing a hosted URL. Tax is additional.
export function validTeamQuote(raw: unknown, productId: string): boolean {
  const cents = TEAM_ORG_MIN_SEATS * planById("team").monthly * 100;
  return z
    .object({
      seats: z.literal(TEAM_ORG_MIN_SEATS),
      min_seats: z.literal(TEAM_ORG_MIN_SEATS),
      amount: z.literal(cents),
      net_amount: z.literal(cents),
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
    .safeParse(raw).success;
}
