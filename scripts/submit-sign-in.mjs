import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// The staging journeys share one IP. Respect one explicit rate limit without
// repeating a failed password, an unknown outcome or a successful login.
export async function submitSignIn(page, base, wait = delay) {
  const button = page.locator("form").getByRole("button", { name: "Sign in with email" });
  const submit = async () => {
    const [response] = await Promise.all([
      page.waitForResponse(
        (reply) =>
          reply.request().method() === "POST" && reply.url() === base + "/api/auth/sign-in/email",
      ),
      button.click(),
    ]);
    return response;
  };
  let response = await submit();
  if (response.status() === 429) {
    const headers = response.headers();
    const seconds = Number(headers["x-retry-after"] ?? headers["retry-after"]);
    assert(Number.isInteger(seconds) && seconds > 0 && seconds <= 60, "Invalid sign-in retry time");
    await wait((seconds + 1) * 1000);
    response = await submit();
  }
  assert(response.ok(), "Email sign-in returned HTTP " + response.status());
}
