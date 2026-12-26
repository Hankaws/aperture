// Use a dedicated sandbox organization. Never print credentials or checkout links.
import { randomUUID } from "node:crypto";
import { polarSandbox } from "../src/lib/billing/polar.server.ts";
if (process.env.POLAR_DISCOUNT_PRO || process.env.POLAR_DISCOUNT_TEAM)
  throw new Error("Remove discount IDs before verifying monthly list prices.");
const api = polarSandbox(process.env);
for (const plan of ["pro", "team"]) {
  const owner = "probe-" + randomUUID();
  const created = await api.create(plan, owner, randomUUID());
  const checked = await api.inspect(plan, owner, created.id);
  if (checked.state !== "open") throw new Error("Checkout unavailable.");
  console.log(plan, checked.netCents, "USD cents before tax, expires", checked.expiresAt);
}
