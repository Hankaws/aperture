import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { genericOAuth } from "better-auth/plugins";
import { accountLinkingPolicy } from "./account-linking.ts";
import {
  addGoogleProblem,
  canConfirmEmail,
  confirmAddedEmail,
  googleProvider,
} from "./confirm-email.ts";
import { AUTH_COOKIES } from "./cookies.ts";
import { EmailPassword } from "./email-password.ts";
import { OAuthState } from "./oauth-state.ts";
import { GROK_PROVIDERS } from "./providers.ts";

const BASE = "http://localhost:3000";
const EMAIL = "owner@example.com";
const PASSWORD = "correct horse battery";

type Profile = { id: string; email: string; emailVerified: boolean };

/** The app's sign-in rules over an in-memory DB, one old password account, and a stand-in broker. */
async function site(profile: Profile) {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const auth = betterAuth({
    baseURL: BASE,
    secret: randomBytes(32).toString("hex"),
    database: memoryAdapter(db),
    account: {
      ...OAuthState.ACCOUNT,
      accountLinking: accountLinkingPolicy(GROK_PROVIDERS.map((p) => p.providerId)),
    },
    user: { validateUserInfo: confirmAddedEmail },
    onAPIError: OAuthState.API_ERROR,
    advanced: AUTH_COOKIES,
    emailAndPassword: EmailPassword.options(),
    plugins: [
      EmailPassword.plugin({
        APERTURE_TEST_PASSWORD_ACCOUNTS: JSON.stringify([
          { email: EMAIL, password: PASSWORD, name: "Owner" },
        ]),
        BETTER_AUTH_URL: BASE,
      }),
      genericOAuth({
        config: GROK_PROVIDERS.map(({ providerId }) => ({
          providerId,
          clientId: "client",
          clientSecret: "secret",
          authorizationUrl: "https://broker.test/authorize",
          tokenUrl: "https://broker.test/token",
          getToken: async () => ({ accessToken: "token", tokenType: "Bearer" as const }),
          getUserInfo: async () => ({ ...profile, name: "From Google" }),
        })),
      }),
    ],
  });

  const jar = new Map<string, string>();
  async function send(path: string, body?: unknown) {
    const res = await auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: body ? "POST" : "GET",
        headers: {
          origin: BASE,
          cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
          ...(body ? { "content-type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    );
    for (const one of res.headers.getSetCookie()) {
      const pair = one.split(";")[0]!;
      const at = pair.indexOf("=");
      if (/Max-Age=0/i.test(one)) jar.delete(pair.slice(0, at));
      else jar.set(pair.slice(0, at), pair.slice(at + 1));
    }
    return res;
  }

  const back = { callbackURL: "/settings?google=added", errorCallbackURL: "/settings" };
  /** To the provider and back. Where the person lands. */
  async function through(path: "/link-social" | "/sign-in/social", provider = "grok-google") {
    const res = await send(path, { provider, ...back });
    if (res.status !== 200) return { status: res.status, at: null };
    const { url } = (await res.json()) as { url: string };
    const state = encodeURIComponent(new URL(url).searchParams.get("state") ?? "");
    const home = await send(`/callback/${provider}?code=abc&state=${state}`);
    return { status: home.status, at: new URL(home.headers.get("location") ?? "", BASE) };
  }
  const signIn = () => send("/sign-in/email", { email: EMAIL, password: PASSWORD });
  await signIn();
  assert.equal(db.user!.length, 1);
  assert.equal(db.user![0]!.emailVerified, false);
  return { db, jar, send, signIn, through };
}

const mine: Profile = { id: "g-1", email: EMAIL, emailVerified: true };

test("Google added from inside a password account confirms its address, and signs in to it", async () => {
  const { db, jar, send, through } = await site(mine);
  const added = await through("/link-social");
  assert.equal(added.at?.search, "?google=added");
  assert.equal(db.user![0]!.emailVerified, true);
  assert.equal(db.user![0]!.name, "Owner", "nothing else of the account changes");
  assert.deepEqual(db.account!.map((a) => a.providerId).sort(), ["credential", "grok-google"]);

  await send("/sign-out", {});
  jar.clear();
  const again = await through("/sign-in/social");
  assert.equal(again.at?.searchParams.get("error"), null);
  assert.equal(db.user!.length, 1, "the same account");
  assert.equal(db.session!.at(-1)!.userId, db.user![0]!.id);
});

test("without the password, Google still neither joins the account nor confirms it", async () => {
  const { db, jar, through } = await site(mine);
  jar.clear();
  const refused = await through("/sign-in/social");
  assert.equal(refused.at?.searchParams.get("error"), "account_not_linked");
  assert.equal((await through("/link-social")).status, 401);
  assert.equal(db.user![0]!.emailVerified, false);
  assert.equal(db.account!.length, 1);
});

test("another Google address is refused, and confirms nothing", async () => {
  const { db, through } = await site({ ...mine, email: "somebody@example.com" });
  const { at } = await through("/link-social");
  assert.equal(at?.searchParams.get("error"), "email_does_not_match");
  assert.match(addGoogleProblem("email_does_not_match"), /another address/);
  assert.equal(db.user![0]!.emailVerified, false);
  assert.equal(db.account!.length, 1);
});

test("an address the provider does not vouch for is not confirmed", async () => {
  const { db, through } = await site({ ...mine, emailVerified: false });
  await through("/link-social");
  assert.equal(db.user![0]!.emailVerified, false);
});

test("X confirms no address, even one it says is confirmed", async () => {
  const { db, through } = await site(mine);
  await through("/link-social", "grok-x");
  assert.equal(db.user![0]!.emailVerified, false);
});

test("a session that ended before Google answered adds nothing", async () => {
  const { db, send, through } = await site(mine);
  const res = await send("/link-social", { provider: "grok-google", callbackURL: "/settings" });
  const { url } = (await res.json()) as { url: string };
  db.session!.length = 0;
  const state = encodeURIComponent(new URL(url).searchParams.get("state") ?? "");
  await send(`/callback/grok-google?code=abc&state=${state}`);
  assert.equal(db.user![0]!.emailVerified, false);
  assert.equal(db.account!.length, 1);
  assert.equal((await through("/link-social")).status, 401);
});

test("the button shows only where it can help", () => {
  const user = { email: EMAIL, emailVerified: false };
  const password = [{ providerId: "credential" }];
  assert.equal(canConfirmEmail(user, password), true);
  assert.equal(canConfirmEmail({ ...user, emailVerified: true }, password), false);
  assert.equal(canConfirmEmail({ ...user, email: "123@x.invalid" }, password), false);
  assert.equal(canConfirmEmail(user, [...password, { providerId: "grok-google" }]), false);
  assert.equal(canConfirmEmail(user, [{ providerId: "grok-gate" }]), false);
  assert.equal(canConfirmEmail(user, null), false, "not before the sign-ins are known");
  assert.equal(canConfirmEmail(null, password), false);
  assert.equal(googleProvider({ direct: true, broker: true }), "google");
  assert.equal(googleProvider({ direct: false, broker: true }), "grok-google");
  assert.equal(googleProvider({ direct: false, broker: false }), null);
});

test("the site itself runs the rule", () => {
  const server = readFileSync(new URL("./server.ts", import.meta.url), "utf8");
  assert.match(server, /validateUserInfo: confirmAddedEmail/);
});
