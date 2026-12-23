// Read a single sandbox delivery as JSON {headers, body}. Preserve body as the original string.
// Expected identifiers come from the test account, never from the delivery.
import { polarSandbox } from "../src/lib/billing/polar.server.ts";
async function check() {
  const env = process.env;
  const {
    POLAR_TEST_USER: userId,
    POLAR_TEST_CHECKOUT: checkoutId,
    POLAR_TEST_PLAN: plan,
    POLAR_TEST_CUSTOMER: customerId,
  } = env;
  if (!userId || !checkoutId || !customerId || !["pro", "team"].includes(plan)) throw new Error();
  let input = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    input += chunk;
    if (input.length > 2100000) throw new Error();
  }
  const { headers, body } = JSON.parse(input);
  if (typeof body !== "string") throw new Error();
  const api = polarSandbox(env);
  const result = await api.subscriptionEvent(new Headers(headers), body, {
    userId,
    checkoutId,
    plan,
    customerId,
  });
  if (!result) throw new Error();
  await api.portal(userId, customerId);
  console.log("Sandbox subscription and portal verified", plan, result.change.status);
}
check().catch(() => {
  console.error(
    "Sandbox verification failed. Check settings, delivery age, signature and account ownership.",
  );
  process.exitCode = 1;
});
