import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { SignJWT, exportJWK, type JWK } from "jose";
import { GATE_JWKS_PATH } from "./gate-identity.server.ts";
import { GATE_SESSION_MARKER_COOKIE } from "./gate-session-marker.ts";
import {
  GATE_PROVIDER_ID,
  gateIdentitySessions,
  type ResponseCookieOptions,
} from "./gate-session.server.ts";

/**
 * "Sign in with Grok" end to end: a real Better Auth over an in-memory database with the gate
 * plugin, asked for /get-session with an `x-grok-identity` token signed by a key a local stand-in
 * gate serves. What it must do: sign in the person the token names, fail closed on a token it
 * cannot verify, keep a session that already belongs to that person, and replace one that does not.
 */

const BASE = "http://localhost:3000";
// Made per run, so no secret-looking value sits in the code.
const SECRET = randomBytes(32).toString("hex");

type Key = { privateKey: KeyObject; jwk: JWK };

async function makeKey(kid: string): Promise<Key> {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return { privateKey, jwk: { ...(await exportJWK(publicKey)), alg: "EdDSA", use: "sig", kid } };
}

let gate: Server;
let origin = "";
let key: Key;
let stranger: Key;
const saved: Record<string, string | undefined> = {};

before(async () => {
  key = await makeKey("gate-key");
  stranger = await makeKey("gate-key"); // same kid, different key: a forged token
  gate = createServer((req, res) => {
    if (req.url !== GATE_JWKS_PATH) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ keys: [key.jwk] }));
  });
  await new Promise<void>((done) => gate.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(gate.address() as AddressInfo).port}`;
  for (const name of ["GROK_GATE_ORIGIN", "GROK_PROJECT_ID", "VITE_AUTH_ENABLED"])
    saved[name] = process.env[name];
  // A workspace preview: the token's audience is "preview" and its issuer is this gate.
  process.env.GROK_GATE_ORIGIN = origin;
  delete process.env.GROK_PROJECT_ID;
  delete process.env.VITE_AUTH_ENABLED;
});

after(async () => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  await new Promise<void>((done) => gate.close(() => done()));
});

async function token(sub: string, claims: Record<string, unknown> = {}, signer: Key = key) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ sub, ...claims })
    .setProtectedHeader({ alg: "EdDSA", kid: signer.jwk.kid })
    .setIssuer(origin)
    .setAudience("preview")
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .sign(signer.privateKey);
}

type SetCookie = { name: string; value: string; options: ResponseCookieOptions };

/** A real Better Auth over an in-memory database, recording the cookies the gate plugin sets. */
function makeAuth() {
  const db: Record<string, Record<string, unknown>[]> = {
    user: [],
    session: [],
    account: [],
    verification: [],
  };
  const set: SetCookie[] = [];
  const auth = betterAuth({
    baseURL: BASE,
    secret: SECRET,
    database: memoryAdapter(db),
    plugins: [
      gateIdentitySessions({
        setResponseCookie: (name, value, options) => {
          set.push({ name, value, options });
        },
      }),
    ],
  });
  return { auth, db, set };
}

type Auth = ReturnType<typeof makeAuth>["auth"];

async function getSession(auth: Auth, headers: Record<string, string>) {
  const res = await auth.handler(new Request(`${BASE}/api/auth/get-session`, { headers }));
  return (await res.json()) as { user?: { id: string; email: string } } | null;
}

/** The browser's Cookie header after the cookies set so far, later values replacing earlier. */
function jar(set: SetCookie[]): string {
  const kept = new Map<string, string>();
  for (const cookie of set) {
    if (cookie.options.maxAge === 0) kept.delete(cookie.name);
    else kept.set(cookie.name, cookie.value);
  }
  return [...kept].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function sessionCookieName(auth: Auth) {
  return (await auth.$context).authCookies.sessionToken.name;
}

test("a verified identity signs that person in, with a gate account, a session cookie and the marker", async () => {
  const { auth, db, set } = makeAuth();
  const body = await getSession(auth, {
    "x-grok-identity": await token("grok-ada", { email: "Ada@Example.com", name: "Ada" }),
  });
  assert.equal(body?.user?.email, "ada@example.com");
  assert.equal(db.user!.length, 1);
  assert.deepEqual(
    db.account!.map((row) => [row.providerId, row.accountId]),
    [[GATE_PROVIDER_ID, "grok-ada"]],
  );
  const name = await sessionCookieName(auth);
  const session = set.find((cookie) => cookie.name === name);
  assert.ok(session?.value, "the session cookie is set");
  assert.equal(session.options.httpOnly, true);
  const marker = set.find((cookie) => cookie.name === GATE_SESSION_MARKER_COOKIE);
  assert.equal(marker?.value, "1");
  assert.equal(marker?.options.httpOnly, false, "the page reads it to hide sign-out");
});

test("a token the gate did not sign signs nobody in and sets no cookie", async () => {
  const { auth, db, set } = makeAuth();
  const body = await getSession(auth, { "x-grok-identity": await token("grok-ada", {}, stranger) });
  assert.equal(body, null);
  assert.equal(db.user!.length, 0);
  assert.equal(db.session!.length, 0);
  assert.deepEqual(set, []);
});

test("a request that already carries a bearer token is left alone", async () => {
  const { auth, db, set } = makeAuth();
  await getSession(auth, {
    authorization: "Bearer not-a-session",
    "x-grok-identity": await token("grok-ada"),
  });
  assert.equal(db.user!.length, 0);
  assert.equal(db.session!.length, 0);
  assert.deepEqual(set, []);
});

test("with the gate off, the identity header does nothing", async () => {
  const { auth, db, set } = makeAuth();
  process.env.VITE_AUTH_ENABLED = "false";
  try {
    await getSession(auth, { "x-grok-identity": await token("grok-ada") });
  } finally {
    delete process.env.VITE_AUTH_ENABLED;
  }
  assert.equal(db.user!.length, 0);
  assert.deepEqual(set, []);
});

test("the same person coming back keeps their session; nobody new is made", async () => {
  const { auth, db, set } = makeAuth();
  const first = await getSession(auth, { "x-grok-identity": await token("grok-ada") });
  const again = await getSession(auth, {
    "x-grok-identity": await token("grok-ada"),
    cookie: jar(set),
  });
  assert.equal(again?.user?.id, first?.user?.id);
  assert.equal(db.user!.length, 1);
  assert.equal(db.session!.length, 1);
});

test("a session that belongs to someone else is ended, and the person the token names is signed in", async () => {
  const { auth, db, set } = makeAuth();
  const ada = await getSession(auth, {
    "x-grok-identity": await token("grok-ada", { email: "ada@example.com" }),
  });
  const grace = await getSession(auth, {
    "x-grok-identity": await token("grok-grace", { email: "grace@example.com" }),
    cookie: jar(set),
  });
  assert.equal(grace?.user?.email, "grace@example.com");
  assert.notEqual(grace?.user?.id, ada?.user?.id);
  // Ada's session row is gone, so her cookie cannot be replayed.
  assert.deepEqual(
    db.session!.map((row) => row.userId),
    [grace?.user?.id],
  );
});

test("leaving the gate clears the marker, so sign-out shows again", async () => {
  const { auth, set } = makeAuth();
  await getSession(auth, { cookie: `${GATE_SESSION_MARKER_COOKIE}=1` });
  assert.deepEqual(
    set.map((cookie) => [cookie.name, cookie.value, cookie.options.maxAge]),
    [[GATE_SESSION_MARKER_COOKIE, "", 0]],
  );
});

test("without the marker, an anonymous request sets nothing", async () => {
  const { auth, set } = makeAuth();
  await getSession(auth, {});
  assert.deepEqual(set, []);
});
