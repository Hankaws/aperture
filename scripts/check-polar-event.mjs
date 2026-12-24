// Read one sandbox delivery or an array of deliveries as JSON {headers, body}.
// Preserve each body as the original string. The database lasts for this run only.
// Expected identifiers come from the test account, never from the delivery.
import { PGlite } from "@electric-sql/pglite";
import { polarPreview } from "../src/lib/billing/polar-preview.server.ts";
import { polarSandbox } from "../src/lib/billing/polar.server.ts";
async function check() {
  const env = process.env;
  const {
    POLAR_TEST_USER: userId,
    POLAR_TEST_CHECKOUT: checkoutId,
    POLAR_TEST_PLAN: plan,
    POLAR_TEST_CUSTOMER: customerId,
    POLAR_TEST_SUBSCRIPTION: subscriptionId,
  } = env;
  if (!userId || !checkoutId || !customerId || !subscriptionId || !["pro", "team"].includes(plan))
    throw new Error();
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 2100000) throw new Error();
  }
  const parsed = JSON.parse(input);
  const deliveries = Array.isArray(parsed) ? parsed : [parsed];
  if (!deliveries.length || deliveries.length > 20) throw new Error();
  const api = polarSandbox(env);
  const db = new PGlite();
  try {
    const preview = await polarPreview(db, api);
    for (const { headers, body } of deliveries) {
      if (typeof body !== "string") throw new Error();
      const outcome = await preview.receive(new Headers(headers), body, {
        userId,
        checkoutId,
        customerId,
        subscriptionId,
        plan,
      });
      if (outcome === "ignored") throw new Error();
      console.log("Sandbox delivery", outcome, "preview plan", await preview.plan(userId));
    }
    await api.portal(userId, customerId);
    console.log("Sandbox portal verified");
  } finally {
    await db.close();
  }
}
check().catch(() => {
  console.error(
    "Sandbox verification failed. Check settings, delivery age, signature and account ownership.",
  );
  process.exitCode = 1;
});
