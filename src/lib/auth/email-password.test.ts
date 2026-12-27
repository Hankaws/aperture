import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { genericOAuth } from "better-auth/plugins";
import { EmailPassword } from "./email-password.ts";

const BASE = "http://localhost:3000";
// Made per run, so no secret-looking value sits in the code.
const SECRET = randomBytes(32).toString("hex");
const OLD_PASSWORD = `old-${randomUUID()}`;

/** The app's email/password config and one Google provider over an in-memory DB, with a stand-in broker. */
function makeAuth(env: Record<string, string> = {}) {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const auth = betterAuth({
    baseURL: BASE,
    secret: SECRET,
    database: memoryAdapter(db),
    emailAndPassword: EmailPassword.options(),
    plugins: [
      EmailPassword.plugin(env),
      genericOAuth({
        config: [
          {
            providerId: "grok-google",
            clientId: "client",
            clientSecret: "secret",
            authorizationUrl: "https://broker.test/authorize",
            tokenUrl: "https://broker.test/token",
            getToken: async () => ({ accessToken: "token", tokenType: "Bearer" }),
            getUserInfo: async () => ({
              id: "google-1",
              email: "new@example.com",
              name: "New person",
              emailVerified: true,
            }),
          },
        ],
      }),
    ],
  });
  return { auth, db };
}

type Handler = { handler: (request: Request) => Promise<Response> };

function post(auth: Handler, path: string, body: unknown, cookie = "") {
  return auth.handler(
    new Request(`${BASE}/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}) },
      body: JSON.stringify(body),
    }),
  );
}

async function addPasswordAccount(
  auth: ReturnType<typeof makeAuth>["auth"],
  email: string,
  password: string,
) {
  const ctx = await auth.$context;
  const user = await ctx.internalAdapter.createUser(
    {
      email,
      name: "Existing",
      emailVerified: false,
    },
    { method: "email-password" },
  );
  await ctx.internalAdapter.linkAccount({
    userId: user.id,
    providerId: "credential",
    accountId: user.id,
    password: await ctx.password.hash(password),
  });
}

test("a direct email sign-up call is refused with a message naming Google or X, and makes no user", async () => {
  const { auth, db } = makeAuth();
  const res = await post(auth, "/sign-up/email", {
    email: "someone@example.com",
    password: "a-long-password",
    name: "Someone",
  });
  assert.equal(res.status, 403);
  const body = (await res.json()) as { message?: string; code?: string };
  assert.equal(body.message, EmailPassword.SIGN_UP_CLOSED);
  assert.equal(body.code, EmailPassword.SIGN_UP_CLOSED_CODE);
  assert.equal(db.user!.length, 0);
});

test("without the plugin, Better Auth's own setting still refuses email sign-up", async () => {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const auth = betterAuth({
    baseURL: BASE,
    secret: SECRET,
    database: memoryAdapter(db),
    emailAndPassword: EmailPassword.options(),
  });
  const res = await post(auth, "/sign-up/email", {
    email: "a@example.com",
    password: "a-long-password",
    name: "A",
  });
  assert.equal(res.status, 400);
  assert.equal(db.user!.length, 0);
});

test("an existing password account still signs in, and a wrong password is still refused", async () => {
  const { auth } = makeAuth();
  await addPasswordAccount(auth, "old@example.com", OLD_PASSWORD);
  const ok = await post(auth, "/sign-in/email", {
    email: "old@example.com",
    password: OLD_PASSWORD,
  });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("set-cookie") ?? "", /session_token=/);
  const wrong = await post(auth, "/sign-in/email", {
    email: "old@example.com",
    password: "not-the-password",
  });
  assert.equal(wrong.status, 401);
});

test("Google sign-in still creates a new account", async () => {
  const { auth, db } = makeAuth();
  const start = await post(auth, "/sign-in/social", {
    provider: "grok-google",
    callbackURL: "/app",
  });
  assert.equal(start.status, 200);
  const { url } = (await start.json()) as { url: string };
  const state = new URL(url).searchParams.get("state") ?? "";
  const cookie = (start.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  const callback = await auth.handler(
    new Request(
      `${BASE}/api/auth/callback/grok-google?code=abc&state=${encodeURIComponent(state)}`,
      {
        headers: { cookie },
      },
    ),
  );
  assert.equal(callback.status, 302);
  assert.equal(new URL(callback.headers.get("location") ?? "", BASE).pathname, "/app");
  assert.deepEqual(
    db.user!.map((u) => u.email),
    ["new@example.com"],
  );
  assert.equal(db.account![0]!.providerId, "grok-google");
});

test("the smoke's password accounts are created only on a local build", () => {
  const accounts = JSON.stringify([
    { email: "s@example.com", password: "smoke-password", name: "Smoke" },
  ]);
  const local = {
    [EmailPassword.TEST_ACCOUNTS_ENV]: accounts,
    BETTER_AUTH_URL: "http://127.0.0.1:8096",
  };
  assert.equal(EmailPassword.testAccounts(local).length, 1);
  const quiet = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(
      EmailPassword.testAccounts({ ...local, DATABASE_URL: "postgres://db/app" }),
      [],
    );
    assert.deepEqual(
      EmailPassword.testAccounts({ ...local, BETTER_AUTH_URL: "https://aperturesais.grok.me" }),
      [],
    );
    assert.deepEqual(
      EmailPassword.testAccounts({ [EmailPassword.TEST_ACCOUNTS_ENV]: accounts }),
      [],
    );
    assert.deepEqual(
      EmailPassword.testAccounts({ ...local, [EmailPassword.TEST_ACCOUNTS_ENV]: "not json" }),
      [],
    );
  } finally {
    console.error = quiet;
  }
  assert.deepEqual(EmailPassword.testAccounts({ BETTER_AUTH_URL: "http://127.0.0.1:8096" }), []);
});

test("on a local build, the smoke's account signs in without a sign-up", async () => {
  const { auth } = makeAuth({
    [EmailPassword.TEST_ACCOUNTS_ENV]: JSON.stringify([
      { email: "Smoke@example.com", password: "smoke-password", name: "Smoke" },
    ]),
    BETTER_AUTH_URL: "http://127.0.0.1:8096",
  });
  const res = await post(auth, "/sign-in/email", {
    email: "smoke@example.com",
    password: "smoke-password",
  });
  assert.equal(res.status, 200);
  const again = await post(auth, "/sign-in/email", {
    email: "smoke@example.com",
    password: "smoke-password",
  });
  assert.equal(again.status, 200);
});
