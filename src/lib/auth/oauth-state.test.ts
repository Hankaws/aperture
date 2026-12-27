import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { genericOAuth } from "better-auth/plugins";
import { accountLinkingPolicy } from "./account-linking.ts";
import { AUTH_COOKIES } from "./cookies.ts";
import { EmailPassword } from "./email-password.ts";
import { grokCallback, grokRedirectURI } from "./grok-callback.ts";
import { OAuthState } from "./oauth-state.ts";
import { GROK_PROVIDERS } from "./providers.ts";

const BASE = "http://localhost:3000";
const SECRET = randomBytes(32).toString("hex");

/** The app's Google and X providers and sign-in rules over an in-memory DB, with a stand-in broker. */
function makeAuth(base = BASE) {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const auth = betterAuth({
    baseURL: base,
    secret: SECRET,
    database: memoryAdapter(db),
    account: {
      ...OAuthState.ACCOUNT,
      accountLinking: accountLinkingPolicy(GROK_PROVIDERS.map((p) => p.providerId)),
    },
    onAPIError: OAuthState.API_ERROR,
    advanced: AUTH_COOKIES,
    emailAndPassword: EmailPassword.options(),
    plugins: [
      EmailPassword.plugin(),
      genericOAuth({
        config: GROK_PROVIDERS.map(({ providerId, idp }) => ({
          providerId,
          redirectURI: grokRedirectURI(base, providerId),
          authorizationUrlParams: { idp, prompt: "login" },
          clientId: "client",
          clientSecret: "secret",
          authorizationUrl: "https://broker.test/authorize",
          tokenUrl: "https://broker.test/token",
          getToken:
            base !== BASE
              ? undefined
              : async () => ({ accessToken: "token", tokenType: "Bearer" as const }),
          // X's emails are synthetic and never verified.
          getUserInfo: async () => ({
            id: `${idp}-1`,
            email: `new-${idp}@example.com`,
            name: `New ${idp}`,
            emailVerified: idp !== "twitter",
          }),
        })),
      }),
    ],
  });
  return { auth, db };
}

type Auth = ReturnType<typeof makeAuth>["auth"];

async function start(auth: Auth, providerId: string) {
  const res = await auth.handler(
    new Request(`${BASE}/api/auth/sign-in/social`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({
        provider: providerId,
        callbackURL: "/app",
        errorCallbackURL: "/login",
      }),
    }),
  );
  assert.equal(res.status, 200);
  const { url } = (await res.json()) as { url: string };
  assert.equal(
    new URL(url).searchParams.get("redirect_uri"),
    `${BASE}/api/auth/callback/${providerId}`,
  );
  const params = new URL(url).searchParams;
  assert.equal(params.get("idp"), GROK_PROVIDERS.find((p) => p.providerId === providerId)?.idp);
  assert.equal(params.get("prompt"), "login");
  const setCookies = res.headers.getSetCookie();
  return {
    state: new URL(url).searchParams.get("state") ?? "",
    setCookies,
    cookie: setCookies.map((c) => c.split(";")[0]).join("; "),
  };
}

function callback(auth: Auth, providerId: string, state: string, cookie: string) {
  return auth.handler(
    new Request(
      `${BASE}/api/auth/callback/${providerId}?code=abc&state=${encodeURIComponent(state)}`,
      { headers: cookie ? { cookie } : {} },
    ),
  );
}

function landing(res: Response) {
  return new URL(res.headers.get("location") ?? "", BASE);
}

test("the state cookie lasts 10 minutes, not 5", async () => {
  const { auth } = makeAuth();
  const { setCookies } = await start(auth, "grok-google");
  const stateCookie = setCookies.find((c) => c.includes("oauth_state"));
  assert.ok(stateCookie, "a state cookie is set");
  assert.match(stateCookie, /Max-Age=600/i);
});

test("every cookie of a sign-in is this site's own", async () => {
  const { auth } = makeAuth();
  const { state, cookie, setCookies } = await start(auth, "grok-google");
  const signedIn = await callback(auth, "grok-google", state, cookie);
  const set = [...setCookies, ...signedIn.headers.getSetCookie()];
  const known = Object.values(AUTH_COOKIES.cookies).map(({ name }) => name) as string[];
  for (const name of [AUTH_COOKIES.cookies.oauth_state.name, known[0]!])
    assert.ok(
      set.some((one) => one.startsWith(`${name}=`)),
      name,
    );
  for (const one of set) {
    // A browser takes a `__Host-` name only like this.
    assert.match(one, /^__Host-/);
    assert.match(one, /; Path=\/(;|$)/i);
    assert.match(one, /; Secure(;|$)/i);
    assert.doesNotMatch(one, /; Domain=/i);
    // Deleting an account ends the cookies of this list.
    assert.ok(known.includes(one.slice(0, one.indexOf("="))), one);
  }
});

test("a state in any other cookie is not taken for this site's own", async () => {
  const { auth, db } = makeAuth();
  const { state, cookie } = await start(auth, "grok-google");
  const other = cookie.replace("__Host-grok-auth.", "better-auth.");
  assert.notEqual(other, cookie);
  const res = await callback(auth, "grok-google", state, other);
  assert.equal(landing(res).pathname, "/login");
  assert.equal(db.session!.length, 0);
});

for (const { providerId, idp } of GROK_PROVIDERS) {
  test(`${providerId}: a sign-in finished after 6 minutes still works, and a first visit makes the account`, async (t) => {
    t.after(() => mock.timers.reset());
    const { auth, db } = makeAuth();
    mock.timers.enable({ apis: ["Date"], now: Date.now() });
    const { state, cookie } = await start(auth, providerId);
    mock.timers.tick(6 * 60 * 1000);
    const res = await callback(auth, providerId, state, cookie);
    assert.equal(res.status, 302);
    assert.equal(landing(res).pathname, "/app");
    assert.deepEqual(
      db.user!.map((u) => u.email),
      [`new-${idp}@example.com`],
    );
    assert.equal(db.account![0]!.providerId, providerId);
    assert.equal(db.session!.length, 1);
  });
}

test("a state older than 10 minutes is refused and sent to /login, with no account made", async (t) => {
  t.after(() => mock.timers.reset());
  const { auth, db } = makeAuth();
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { state, cookie } = await start(auth, "grok-google");
  mock.timers.tick(11 * 60 * 1000);
  const res = await callback(auth, "grok-google", state, cookie);
  assert.equal(res.status, 302);
  const to = landing(res);
  assert.equal(to.pathname, "/login");
  assert.equal(OAuthState.isGone(to.searchParams.get("error") ?? undefined), true);
  assert.equal(db.user!.length, 0);
  assert.equal(db.session!.length, 0);
});

test("a callback with no state cookie is refused and sent to /login", async () => {
  const { auth, db } = makeAuth();
  const { state } = await start(auth, "grok-google");
  const res = await callback(auth, "grok-google", state, "");
  assert.equal(landing(res).pathname, "/login");
  assert.equal(OAuthState.isGone(landing(res).searchParams.get("error") ?? undefined), true);
  assert.equal(db.user!.length, 0);
});

test("a state from another attempt is refused", async () => {
  const { auth, db } = makeAuth();
  const first = await start(auth, "grok-google");
  const second = await start(auth, "grok-google");
  const res = await callback(auth, "grok-google", first.state, second.cookie);
  assert.equal(landing(res).pathname, "/login");
  assert.notEqual(landing(res).searchParams.get("error"), null);
  assert.equal(db.user!.length, 0);
  assert.equal(db.session!.length, 0);
});

test("a forged state value is refused", async () => {
  const { auth, db } = makeAuth();
  const { cookie } = await start(auth, "grok-google");
  const res = await callback(auth, "grok-google", "forged-state", cookie);
  assert.equal(landing(res).pathname, "/login");
  assert.equal(db.user!.length, 0);
});

test("email sign-up is still closed", async () => {
  const { auth, db } = makeAuth();
  const res = await auth.handler(
    new Request(`${BASE}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE },
      body: JSON.stringify({ email: "a@example.com", password: "a-long-password", name: "A" }),
    }),
  );
  assert.equal(res.status, 403);
  assert.equal(db.user!.length, 0);
});

test("only the codes that mean the state is gone get the 'took too long' message", () => {
  for (const code of ["state_mismatch", "state_invalid", "state_not_found"])
    assert.equal(OAuthState.isGone(code), true);
  for (const code of ["account_not_linked", "access_denied", undefined])
    assert.equal(OAuthState.isGone(code), false);
});

for (const { providerId } of GROK_PROVIDERS) {
  for (const incoming of ["https://aperturesais.grok.me", "http://internal:8080"]) {
    test(`${providerId}: hosted login via ${incoming} and token exchange use the same registered callback`, async (t) => {
      const origin = "https://aperturesais.grok.me";
      const expected = origin + "/api/auth/oauth2/callback/" + providerId;
      const { auth, db } = makeAuth(origin);
      const res = await auth.handler(
        new Request(origin + "/api/auth/sign-in/social", {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({ provider: providerId, callbackURL: "/app" }),
        }),
      );
      const params = new URL((await res.json()).url).searchParams;
      assert.equal(params.get("redirect_uri"), expected);
      const cookie = res.headers
        .getSetCookie()
        .map((c) => c.split(";")[0])
        .join("; ");
      const back = new URL(expected.replace(origin, incoming));
      back.searchParams.set("code", "example");
      back.searchParams.set("state", params.get("state")!);
      let exchanged = "";
      t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = new Request(input, init);
        assert.equal(req.url, "https://broker.test/token");
        exchanged = new URLSearchParams(await req.text()).get("redirect_uri") ?? "";
        return Response.json({ access_token: "token", token_type: "Bearer" });
      });
      const result = await auth.handler(
        grokCallback(new Request(back, { headers: { cookie } }), origin),
      );
      assert.equal(result.status, 302);
      assert.equal(exchanged, expected);
      assert.equal(landing(result).pathname, "/app");
      assert.equal(db.session!.length, 1);
    });
  }
}

test("other hosts and unrelated callbacks keep their normal routing", () => {
  assert.equal(grokRedirectURI(undefined, "grok-x"), undefined);
  assert.equal(grokRedirectURI(BASE, "grok-x"), undefined);
  for (const url of [
    BASE + "/api/auth/oauth2/callback/grok-x",
    "https://aperturesais.grok.me/api/auth/oauth2/callback/other",
    "https://aperturesais.grok.me/api/auth/callback/grok-google",
  ]) {
    const request = new Request(url);
    assert.equal(grokCallback(request), request);
  }
});

test("the hosted alias only rewrites the callback path, ignoring forwarded headers", () => {
  const hosted = "https://aperturesais.grok.me";
  const url = "http://internal:8080/api/auth/oauth2/callback/grok-google?state=a%2Bb&code=test";
  const request = new Request(url, { headers: { "x-forwarded-host": "aperturesais.grok.me" } });
  assert.equal(grokCallback(request, BASE), request);
  assert.equal(grokCallback(request, hosted).url, url.replace("/oauth2/", "/"));
  const post = new Request(url, { method: "POST" });
  assert.equal(grokCallback(post, hosted), post);
});
