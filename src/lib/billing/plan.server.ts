import { planById, type Plan } from "./plans.ts";

/** Community accounts never inherit commercial access from a restored database. */
export async function planFor(_userId: string): Promise<Plan> {
  return planById("hobby");
}
