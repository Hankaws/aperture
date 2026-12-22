/**
 * Whether a session may still be used, asked of the database rather than of the
 * signed cookies. Better Auth caches the session in a signed `session_data`
 * cookie for five minutes and accepts it without a lookup, so a session that was
 * revoked, or lost to a database recovery, would otherwise keep working. No `@/`
 * imports: the tests run this against real Better Auth and PGlite.
 */
import { operatorCredentialFloor } from "../security/credential-floor.ts";

type Queryable = { query<T>(text: string, params?: unknown[]): Promise<T[]> };

/**
 * True when this session's own row is still there, belongs to this user, has not
 * expired, was issued after any recovery, and the account is not deleted.
 */
export async function sessionIsLive(
  sql: Queryable,
  session: { id: string; userId: string },
): Promise<boolean> {
  const rows = await sql.query<{ live: boolean }>(
    `select not aperture_account_deleted($2) and exists (
       select 1 from "session" s
       where s."id"=$1 and s."userId"=$2 and s."expiresAt">now()
         and aperture_credential_current(s."createdAt",$3::timestamptz)
     ) as live`,
    [session.id, session.userId, operatorCredentialFloor()],
  );
  return rows.length === 1 && rows[0]!.live === true;
}

/** The session token inside a signed `token.signature` value, as Better Auth stores it. */
function tokenOf(signed: string): string {
  let value = signed;
  try {
    value = decodeURIComponent(signed);
  } catch {
    // Not URL-encoded: use it as sent.
  }
  return value.split(".")[0]!;
}

type CookieNames = { token: string; data: string };

/** A request's cookies split into the cached session, its tokens, and the rest. */
function readCookies(header: string | null, names: CookieNames) {
  const kept: string[] = [];
  const tokens: string[] = [];
  let cached = false;
  for (const part of (header ?? "").split(";")) {
    const pair = part.trim();
    if (!pair) continue;
    const at = pair.indexOf("=");
    const name = at < 0 ? pair : pair.slice(0, at);
    // Better Auth splits a large cache over `<name>.0`, `<name>.1`, …
    if (name === names.data || name.startsWith(`${names.data}.`)) {
      cached = true;
      continue;
    }
    if (name === names.token) tokens.push(tokenOf(pair.slice(at + 1)));
    kept.push(pair);
  }
  return { kept: kept.join("; "), tokens, cached };
}

/**
 * Prepares a request for Better Auth's own HTTP routes, which read sessions
 * themselves. Ends any session it presents that was issued before a recovery,
 * and drops the cached copy so Better Auth has to look the session up. A session
 * whose row is gone is then refused, and its cookies cleared, by Better Auth.
 */
export async function withoutStaleSession(
  sql: Queryable,
  request: Request,
  names: CookieNames,
): Promise<Request> {
  const { kept, tokens, cached } = readCookies(request.headers.get("cookie"), names);
  const bearer = /^Bearer\s+(\S+)\s*$/i.exec(request.headers.get("authorization") ?? "")?.[1];
  if (bearer) tokens.push(tokenOf(bearer));
  if (tokens.length) {
    await sql.query(
      `delete from "session" where "token"=any($1::text[])
         and not aperture_credential_current("createdAt",$2::timestamptz)`,
      [tokens, operatorCredentialFloor()],
    );
  }
  if (!cached) return request;
  const headers = new Headers(request.headers);
  if (kept) headers.set("cookie", kept);
  else headers.delete("cookie");
  return new Request(request.url, {
    method: request.method,
    headers,
    signal: request.signal,
    ...(request.body ? { body: request.body, duplex: "half" } : {}),
  } as RequestInit);
}
