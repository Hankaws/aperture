import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins";
import { CREDENTIAL_FLOOR_ENV } from "../security/credential-floor.ts";
import { accountStaysLive } from "../agent/account-run-fence.ts";
import { findAgentToken, newAgentToken } from "../mcp-server/tokens.ts";
import { pgliteDialect } from "./pglite-dialect.ts";
import { sessionIsLive, withoutStaleSession } from "./session-revocation.ts";

/**
 * Real Better Auth with its cookie cache on, over the complete migration stack.
 * Each test signs in, takes the session away the way a revocation or a database
 * recovery would, and presents the same signed cookies again.
 */
const BASE = "http://localhost:3000";
const NAMES = { token: "fixture.session_token", data: "fixture.session_data" };
const PASSWORD = randomBytes(16).toString("hex");
const HOUR = 3_600_000;

const pg = new PGlite();
const sql = {
  query: async <T>(text: string, params: unknown[] = []) => (await pg.query<T>(text, params)).rows,
};
const auth = betterAuth({
  baseURL: BASE,
  secret: randomBytes(32).toString("hex"),
  database: { dialect: pgliteDialect(async () => pg), type: "postgres" },
  emailAndPassword: { enabled: true },
  session: { cookieCache: { enabled: true, maxAge: 300 } },
  rateLimit: { enabled: false },
  advanced: {
    cookies: { session_token: { name: NAMES.token }, session_data: { name: NAMES.data } },
  },
  plugins: [bearer()],
});

before(async () => {
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
    await pg.exec(await readFile(new URL(file, dir), "utf8"));
});
after(() => pg.close());

const post = (path: string, body: unknown, cookie = "") =>
  new Request(`${BASE}/api/auth${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, cookie },
    body: JSON.stringify(body),
  });

/** A new account with a cached session, as its browser holds it. */
async function signUp(name: string) {
  const res = await auth.handler(
    post("/sign-up/email", { name, email: `${name}@example.test`, password: PASSWORD }),
  );
  assert.equal(res.status, 200);
  const cookies = new Map(
    res.headers.getSetCookie().map((line) => {
      const pair = line.split(";")[0]!;
      return [pair.slice(0, pair.indexOf("=")), pair] as const;
    }),
  );
  const token = cookies.get(NAMES.token)!;
  const data = cookies.get(NAMES.data)!;
  assert.ok(token && data, "both the token and the cached session are set");
  return { name, token, data, cookie: `${token}; ${data}; theme=dark` };
}

const raw = (cookie: string) => new Headers({ cookie });
/** As `getSessionUser` resolves a caller: Better Auth's answer, then the stored row. */
async function serverUser(cookie: string) {
  const session = await auth.api.getSession({ headers: raw(cookie) });
  if (!session) return null;
  const { id, userId } = session.session;
  return (await sessionIsLive(sql, { id, userId })) ? session.user.name : null;
}
/** As the `/api/auth/*` route answers. */
async function httpUser(headers: Record<string, string>) {
  const request = new Request(`${BASE}/api/auth/get-session`, { headers });
  const res = await auth.handler(await withoutStaleSession(sql, request, NAMES));
  const body = (await res.json()) as { user?: { name: string } } | null;
  return { name: body?.user?.name ?? null, cleared: res.headers.getSetCookie().join("\n") };
}

test("a cached session stops working as soon as its row is revoked, for that session only", async () => {
  const a = await signUp("revoked");
  const b = await signUp("bystander");
  assert.equal(await serverUser(a.cookie), "revoked");
  assert.equal((await httpUser({ cookie: a.cookie })).name, "revoked");

  await pg.query(
    `delete from "session" where "userId"=(select "id" from "user" where "name"='revoked')`,
  );
  // Better Auth alone still accepts the signed cache: this is what is being closed.
  assert.equal((await auth.api.getSession({ headers: raw(a.cookie) }))?.user.name, "revoked");
  assert.equal(await serverUser(a.cookie), null);
  const http = await httpUser({ cookie: a.cookie });
  assert.equal(http.name, null);
  assert.match(http.cleared, new RegExp(`${NAMES.token}=;`), "the browser is told to drop it");

  // Someone else's live token does not vouch for the revoked session's cache.
  const mixed = `${b.token}; ${a.data}`;
  // A mismatched cache is discarded and the live token identifies its own user.
  assert.equal(await serverUser(mixed), "bystander");
  // A valid cache cannot revive a revoked token.
  const reversed = `${a.token}; ${b.data}`;
  assert.equal(await serverUser(reversed), null);
  assert.equal((await httpUser({ cookie: reversed })).name, null);
  assert.equal((await httpUser({ cookie: mixed })).name, "bystander");
  assert.equal(await serverUser(b.cookie), "bystander");
});

test("after a recovery, a session or agent token issued earlier is refused even if its row returns", async () => {
  const old = await signUp("restored");
  const [user] = await sql.query<{ id: string }>(`select "id" from "user" where "name"='restored'`);
  const agent = newAgentToken();
  const addToken = (made: { hash: string }, id: string) =>
    pg.query(
      "insert into agent_tokens(id,user_id,name,token_hash,hint) values ($1,$2,'Agent',$3,'hint')",
      [id, user!.id, made.hash],
    );
  await addToken(agent, "old");
  assert.equal((await findAgentToken(sql, agent.token))?.user_id, user!.id);
  await pg.query(
    "insert into credential_recovery(recovery_id,not_before) values (gen_random_uuid(),clock_timestamp())",
  );
  try {
    assert.equal(await findAgentToken(sql, agent.token), null);
    assert.equal(await serverUser(old.cookie), null);
    // The bearer form the live preview uses reads the same row.
    const signed = decodeURIComponent(old.token.slice(old.token.indexOf("=") + 1));
    assert.equal((await httpUser({ authorization: `Bearer ${signed}` })).name, null);
    assert.equal((await httpUser({ cookie: old.cookie })).name, null);
    // Signing in again, and making a new token, works straight away.
    const res = await auth.handler(
      await withoutStaleSession(
        sql,
        post("/sign-in/email", { email: "restored@example.test", password: PASSWORD }, old.cookie),
        NAMES,
      ),
    );
    assert.equal(res.status, 200, "the request body survives losing its cached cookie");
    const cookie = res.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    assert.equal(await serverUser(cookie), "restored");
    const next = newAgentToken();
    await addToken(next, "new");
    assert.equal((await findAgentToken(sql, next.token))?.user_id, user!.id);
  } finally {
    await pg.exec("delete from credential_recovery");
  }
});

test("the operator's cutoff applies to a database that carries no recovery mark", async (t) => {
  const a = await signUp("unmarked");
  t.after(() => delete process.env[CREDENTIAL_FLOOR_ENV]);
  process.env[CREDENTIAL_FLOOR_ENV] = new Date(Date.now() - HOUR).toISOString();
  assert.equal(await serverUser(a.cookie), "unmarked");
  await pg.exec(
    `update "session" set "createdAt"=now()-interval '2 hours'
     where "userId"=(select "id" from "user" where "name"='unmarked')`,
  );
  assert.equal(await serverUser(a.cookie), null);
  assert.equal((await httpUser({ cookie: a.cookie })).name, null);
});

test("an expired session, another user's session and a deleted account are not live", async () => {
  await signUp("owner");
  await signUp("other");
  const rows = await sql.query<{ id: string; userId: string; name: string }>(
    `select s."id",s."userId",u."name" from "session" s join "user" u on u."id"=s."userId"
     where u."name" in ('owner','other') order by u."name" desc`,
  );
  const [owner, other] = rows as [(typeof rows)[0], (typeof rows)[0]];
  assert.equal(await sessionIsLive(sql, owner), true);
  assert.equal(await sessionIsLive(sql, { id: owner.id, userId: other.userId }), false);
  await pg.query(`update "session" set "expiresAt"=now() where "id"=$1`, [other.id]);
  assert.equal(await sessionIsLive(sql, other), false);
  await pg.query(
    "insert into account_deletion_fences(owner_hash) values (aperture_owner_hash($1))",
    [owner.userId],
  );
  assert.equal(await sessionIsLive(sql, owner), false);
});

test("an agent run in progress stops when the database is recovered or its account deleted", async () => {
  await signUp("runner");
  const [user] = await sql.query<{ id: string }>(`select "id" from "user" where "name"='runner'`);
  const before = accountStaysLive(sql, user!.id);
  assert.equal(await before(), true);
  assert.equal(await before(), true);
  await pg.exec(
    "insert into credential_recovery(recovery_id,not_before) values (gen_random_uuid(),clock_timestamp())",
  );
  try {
    assert.equal(await before(), false);
    const since = accountStaysLive(sql, user!.id);
    assert.equal(await since(), true, "a run started after the recovery is unaffected");
    await pg.query(
      "insert into account_deletion_fences(owner_hash) values (aperture_owner_hash($1))",
      [user!.id],
    );
    assert.equal(await since(), false);
  } finally {
    await pg.exec("delete from credential_recovery");
  }
});
