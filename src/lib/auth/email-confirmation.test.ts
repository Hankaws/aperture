import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { EmailConfirmation, type Query } from "./email-confirmation.ts";
import { EmailConfirmationPlugin } from "./email-confirmation-plugin.ts";
import type { MailMessage, MailTransport } from "./mailer.ts";
import { pgliteDialect } from "./pglite-dialect.ts";

const BASE = "http://localhost:8080";
const dir = new URL("../../../migrations/", import.meta.url);
const migrations = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

async function database(upTo = "~") {
  const pg = new PGlite();
  for (const file of migrations.filter((f) => f < upTo)) {
    await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const query: Query = async (text, params) =>
    (await pg.query<Record<string, unknown>>(text, params)).rows;
  return { pg, query };
}

/** A real Better Auth, wired as `server.ts` wires it, on an in-memory database with the real migrations. */
async function site(options: { mail?: boolean } = {}) {
  const { pg, query } = await database();
  const outbox: MailMessage[] = [];
  const transport: MailTransport = { name: "outbox", send: async (m) => void outbox.push(m) };
  const auth = betterAuth({
    baseURL: BASE,
    secret: randomBytes(32).toString("hex"),
    database: { dialect: pgliteDialect(() => pg), type: "postgres" },
    emailAndPassword: { enabled: true, autoSignIn: false },
    rateLimit: { enabled: false },
    plugins: [
      EmailConfirmationPlugin.create({
        query,
        transport: () => (options.mail === false ? null : transport),
      }),
    ],
  });
  const post = (path: string, body: unknown) =>
    auth.handler(
      new Request(`${BASE}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: BASE },
        body: JSON.stringify(body),
      }),
    );
  const get = (url: string) => auth.handler(new Request(url, { redirect: "manual" }));
  const signUp = (email: string, password = "correct-horse-battery") =>
    post("/sign-up/email", { email, password, name: "Ada" });
  const signIn = (email: string, password = "correct-horse-battery") =>
    post("/sign-in/email", { email, password });
  const linkIn = (m: MailMessage | undefined) => m?.text.match(/https?:\/\/\S+/)?.[0] ?? "";
  return { pg, query, auth, outbox, post, get, signUp, signIn, linkIn };
}

const json = async (res: Response) =>
  (await res.json().catch(() => ({}))) as Record<string, unknown>;

test("sign-up with a password gives no session, and signing in is refused until the email is confirmed", async () => {
  const s = await site();
  const up = await s.signUp("ada@example.com");
  assert.equal(up.status, 200);
  const body = await json(up);
  assert.equal(body.token, null, "sign-up hands out no session");
  assert.equal(up.headers.get("set-cookie")?.includes("session_token=") ?? false, false);

  assert.equal(s.outbox.length, 1, "sign-up sends one confirmation email");
  assert.equal(s.outbox[0]!.to, "ada@example.com");
  assert.match(s.linkIn(s.outbox[0]), /\/api\/auth\/email-confirmation\/confirm\?token=/);

  const refused = await s.signIn("ada@example.com");
  assert.equal(refused.status, 403);
  assert.equal((await json(refused)).code, "EMAIL_NOT_VERIFIED");
  const sessions = await s.query(`select count(*)::int as n from "session"`);
  assert.equal(sessions[0]!.n, 0, "no session row exists for the unconfirmed account");
});

test("the link confirms the email once, and then signing in works", async () => {
  const s = await site();
  await s.signUp("bo@example.com");
  const link = s.linkIn(s.outbox[0]);

  const confirmed = await s.get(link);
  assert.equal(confirmed.status, 302);
  assert.equal(confirmed.headers.get("location"), "/login?confirmed=1");

  const signedIn = await s.signIn("bo@example.com");
  assert.equal(signedIn.status, 200);
  assert.ok((await json(signedIn)).token, "signing in after confirming gives a session");

  const again = await s.get(link);
  assert.equal(again.headers.get("location"), "/login?confirm_error=used", "a link works once");
});

test("a link past 24 hours, a made-up token and a stored hash are all refused", async () => {
  const s = await site();
  await s.signUp("cy@example.com");
  const link = s.linkIn(s.outbox[0]);
  const token = new URL(link).searchParams.get("token")!;

  const stored = await s.query(`select token_hash from email_confirmation_tokens`);
  assert.equal(stored.length, 1);
  assert.notEqual(stored[0]!.token_hash, token, "the raw token is never stored");
  assert.equal(stored[0]!.token_hash, EmailConfirmation.hashToken(token));
  const byHash = await s.get(
    `${BASE}/api/auth/email-confirmation/confirm?token=${stored[0]!.token_hash}`,
  );
  assert.equal(
    byHash.headers.get("location"),
    "/login?confirm_error=invalid",
    "the stored hash is not a link",
  );

  const madeUp = await s.get(`${BASE}/api/auth/email-confirmation/confirm?token=not-a-real-token`);
  assert.equal(madeUp.headers.get("location"), "/login?confirm_error=invalid");

  await s.query(`update email_confirmation_tokens set expires_at = now() - interval '1 minute'`);
  const expired = await s.get(link);
  assert.equal(expired.headers.get("location"), "/login?confirm_error=expired");
  assert.equal((await s.signIn("cy@example.com")).status, 403, "an expired link confirms nothing");
});

test("resend sends a new link, waits a minute between sends and stops at five a day", async () => {
  const s = await site();
  await s.signUp("di@example.com");
  assert.equal(s.outbox.length, 1);

  const tooSoon = await s.post("/email-confirmation/resend", { email: "di@example.com" });
  assert.equal(tooSoon.status, 429);
  assert.equal((await json(tooSoon)).code, "CONFIRMATION_RESEND_LIMITED");
  assert.equal(s.outbox.length, 1, "a resend inside a minute sends nothing");

  for (let sent = 2; sent <= 5; sent++) {
    await s.query(
      `update email_confirmation_tokens set created_at = created_at - interval '2 minutes'`,
    );
    const res = await s.post("/email-confirmation/resend", { email: "DI@example.com" });
    assert.equal(res.status, 200, `resend ${sent} is sent`);
    assert.equal(s.outbox.length, sent);
  }
  await s.query(
    `update email_confirmation_tokens set created_at = created_at - interval '2 minutes'`,
  );
  const capped = await s.post("/email-confirmation/resend", { email: "di@example.com" });
  assert.equal(capped.status, 429, "the sixth email in a day is refused");

  const newest = s.linkIn(s.outbox.at(-1));
  assert.equal((await s.get(newest)).headers.get("location"), "/login?confirmed=1");
  assert.equal(
    (await s.get(s.linkIn(s.outbox[0]))).headers.get("location"),
    "/login?confirm_error=used",
    "confirming spends the account's older links",
  );
});

test("resend answers the same for an unknown address and a confirmed one, and sends nothing", async () => {
  const s = await site();
  const unknown = await s.post("/email-confirmation/resend", { email: "nobody@example.com" });
  assert.equal(unknown.status, 200);
  await s.signUp("ed@example.com");
  await s.get(s.linkIn(s.outbox[0]));
  await s.query(
    `update email_confirmation_tokens set created_at = created_at - interval '2 minutes'`,
  );
  const confirmed = await s.post("/email-confirmation/resend", { email: "ed@example.com" });
  assert.equal(confirmed.status, 200);
  assert.equal(s.outbox.length, 1);
});

test("without a mail provider, sign-up is refused with a clear error and no account is made", async () => {
  const s = await site({ mail: false });
  const res = await s.signUp("fa@example.com");
  assert.equal(res.status, 503);
  const body = await json(res);
  assert.equal(body.code, "EMAIL_DELIVERY_UNAVAILABLE");
  assert.match(String(body.message), /can't send confirmation emails/);
  const users = await s.query(`select count(*)::int as n from "user"`);
  assert.equal(users[0]!.n, 0);
  assert.equal(
    (await s.post("/email-confirmation/resend", { email: "fa@example.com" })).status,
    503,
  );
});

test("Google, X and the Grok gate never need confirming, whatever their email says", async () => {
  const s = await site();
  await s.query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ('x-user', 'X', 'x@synthetic.invalid', false)`,
  );
  await s.query(
    `insert into "account" ("id", "accountId", "providerId", "userId", "updatedAt") values ('a1', 'x1', 'grok-x', 'x-user', now())`,
  );
  assert.equal(await EmailConfirmation.needsConfirmation(s.query, "x-user"), false);
  const ctx = await s.auth.$context;
  const session = await ctx.internalAdapter.createSession("x-user");
  assert.ok(session?.token, "an OAuth-only account gets a session");
});

test("password accounts made before this change keep signing in, without being marked confirmed", async () => {
  const { pg, query } = await database("0023");
  await query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ('old', 'Old', 'old@example.com', false)`,
  );
  await query(
    `insert into "account" ("id", "accountId", "providerId", "userId", "updatedAt") values ('a-old', 'old', 'credential', 'old', now())`,
  );
  await pg.exec(readFileSync(new URL("0023_email_confirmation.sql", dir), "utf8"));
  assert.equal(await EmailConfirmation.needsConfirmation(query, "old"), false);
  const user = await query(`select "emailVerified" from "user" where "id" = 'old'`);
  assert.equal(
    user[0]!.emailVerified,
    false,
    "still unverified, so Google or X sign-in will not join it",
  );

  await query(
    `insert into "user" ("id", "name", "email", "emailVerified") values ('new', 'New', 'new@example.com', false)`,
  );
  await query(
    `insert into "account" ("id", "accountId", "providerId", "userId", "updatedAt") values ('a-new', 'new', 'credential', 'new', now())`,
  );
  assert.equal(
    await EmailConfirmation.needsConfirmation(query, "new"),
    true,
    "a later sign-up is not exempt",
  );
});
