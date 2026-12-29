import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { genericOAuth } from "better-auth/plugins";
import { EmailPassword } from "./email-password.ts";
import { signInAddress } from "../security/visitor-address.ts";
import { AUTH_LIMITS } from "./limits.ts";
import { OAuthState } from "./oauth-state.ts";

const BASE = "http://localhost:3000";

/** The app's sign-in with its limits on, asked by many people at one address. */
function site(address: string, named: string | null = null) {
  const auth = betterAuth({
    baseURL: BASE,
    secret: randomBytes(32).toString("hex"),
    database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
    rateLimit: { enabled: true, ...AUTH_LIMITS },
    advanced: signInAddress(named),
    account: OAuthState.ACCOUNT,
    onAPIError: OAuthState.API_ERROR,
    emailAndPassword: EmailPassword.options(),
    plugins: [
      genericOAuth({
        config: [
          {
            providerId: "grok-google",
            clientId: "client",
            clientSecret: "secret",
            authorizationUrl: "https://broker.test/authorize",
            tokenUrl: "https://broker.test/token",
          },
        ],
      }),
    ],
  });
  const ask = async (path: string, body?: Record<string, string>, own?: string) => {
    const answer = await auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          "content-type": "application/json",
          origin: BASE,
          "x-forwarded-for": address,
          ...(own && { "cf-connecting-ip": own }),
        },
        body: body && JSON.stringify(body),
      }),
    );
    return answer.status;
  };
  return {
    start: () => ask("/sign-in/social", { provider: "grok-google", callbackURL: "/app" }),
    // Back from Google without an account picked: it lands on the sign-in page.
    back: () => ask("/callback/grok-google?error=access_denied"),
    /** `own`: the visitor's address, as a server in front of the site passes it on. */
    password: (own?: string) =>
      ask("/sign-in/email", { email: "someone@example.com", password: randomUUID() }, own),
  };
}

test("fifty people start a sign-in with Google in the same moment", async () => {
  const { start } = site("203.0.113.1");
  const answers = await Promise.all(Array.from({ length: 50 }, start));
  assert.deepEqual([...new Set(answers)], [200]);
});

test("people who sign in one after the other never add up to the limit", async (t) => {
  t.after(() => mock.timers.reset());
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { start, back } = site("203.0.113.2");
  for (let person = 1; person <= 120; person++) {
    mock.timers.tick(2_000);
    assert.equal(await start(), 200, `start ${person}`);
    assert.equal(await back(), 302, `return ${person}`);
  }
});

test("a flood of starts still meets a limit", async () => {
  const { start } = site("203.0.113.3");
  const answers = [];
  for (let one = 0; one < 101; one++) answers.push(await start());
  assert.equal(answers.at(-1), 429);
});

test("a password is guessed three times, then no more for a while", async () => {
  const { password } = site("203.0.113.4");
  assert.deepEqual(
    [await password(), await password(), await password(), await password()],
    [401, 401, 401, 429],
  );
});

test("sign-in counts by the header that the setting names", async () => {
  const guesses = async (named: string | null, address: string) => {
    const { password } = site(address, named);
    for (let guess = 1; guess <= 3; guess++) await password("203.0.113.9");
    return [await password("203.0.113.9"), await password("203.0.113.10")];
  };
  assert.deepEqual(await guesses(null, "198.51.100.1"), [429, 429]);
  assert.deepEqual(await guesses("cf-connecting-ip", "198.51.100.2"), [429, 401]);
});
