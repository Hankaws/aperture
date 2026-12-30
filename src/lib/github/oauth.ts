/**
 * Connect GitHub with GitHub's own approval screen (OAuth, web flow) instead
 * of a pasted token. Pure, for tests: the routes in `src/routes/api/github/`
 * read the request, call GitHub and store the token.
 *
 * The flow: `/api/github/connect?next=/bot` sets a short-lived cookie with a
 * random secret and where to come back to, and sends the browser to GitHub.
 * GitHub sends it to `/api/github/callback?code=…&state=…`; the state must
 * fit the cookie and the account (so only the browser that started it can
 * finish it, for the account that did), the code is traded for a token, and
 * the token is saved on the signed-in account exactly as a pasted one is. The
 * browser lands back on `next` with `?github=connected`, `denied` or `failed`.
 */

/** What the token can do: the same scopes the pasted token asks for. */
export const GITHUB_OAUTH_SCOPES = "repo workflow";
export const GITHUB_CONNECT_PATH = "/api/github/connect";
export const GITHUB_CALLBACK_PATH = "/api/github/callback";
/** Ten minutes to approve on GitHub; after that the cookie is gone and the flow starts again. */
export const STATE_MAX_AGE = 600;

/** The cookie's name. A browser takes a `__Host-` name only from this very site, over https. */
export function stateCookieName(secure: boolean): string {
  return `${secure ? "__Host-" : ""}aperture_github_oauth`;
}

export type ConnectOutcome = "connected" | "denied" | "failed" | "unavailable";

/** GitHub's approval page for this app. */
export function authorizeUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const query = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    scope: GITHUB_OAUTH_SCOPES,
    state: input.state,
    allow_signup: "true",
  });
  return `https://github.com/login/oauth/authorize?${query.toString()}`;
}

/**
 * Where to come back to: a path on this site, or `/bot`. A full URL, a
 * protocol-relative `//host`, a backslash trick or anything that is not a
 * path is refused, so the flow cannot be used to send someone elsewhere.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || next.length > 300) return "/bot";
  if (!next.startsWith("/") || next.startsWith("//") || /[\\\s]/.test(next)) return "/bot";
  try {
    const url = new URL(next, "https://aperture.invalid");
    if (url.origin !== "https://aperture.invalid") return "/bot";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/bot";
  }
}

/** The pages sign-in can send someone back to; `/login` reads the same list. */
export const SIGN_IN_PAGES = ["/app", "/bot", "/chat", "/check", "/settings", "/team"] as const;

/**
 * Where a signed-out visitor goes to sign in before connecting GitHub, so they land back where
 * they were: one of the pages sign-in returns to (`/bot` for any other), and on `/check` the pull
 * request it was checking, so the check runs again once they are in.
 */
export function signInPath(next: string): string {
  const url = new URL(safeNext(next), "https://aperture.invalid");
  const page = (SIGN_IN_PAGES as readonly string[]).includes(url.pathname) ? url.pathname : "/bot";
  const query = new URLSearchParams({ next: page });
  const pr = url.searchParams.get("pr");
  if (page === "/check" && pr) query.set("pr", pr.slice(0, 300));
  return `/login?${query.toString()}`;
}

/** `next` with `github=<outcome>` in its query, keeping what was there. */
export function withOutcome(next: string, outcome: ConnectOutcome): string {
  const url = new URL(safeNext(next), "https://aperture.invalid");
  url.searchParams.set("github", outcome);
  return `${url.pathname}${url.search}${url.hash}`;
}

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

/** What one browser starts a flow with, kept in its cookie. */
export function newSecret(): string {
  return hex(crypto.getRandomValues(new Uint8Array(24)));
}

/** The state GitHub carries there and back: it fits this browser's secret and this account only. */
export async function stateFor(secret: string, userId: string): Promise<string> {
  const text = new TextEncoder().encode(`${secret}:${userId}`);
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", text)));
}

/** The cookie's value: the secret and where to come back to. */
export function stateCookieValue(secret: string, next: string): string {
  return `${secret}.${encodeURIComponent(safeNext(next))}`;
}

/** The secret and `next` back from the cookie, or null when it is missing or malformed. */
export function readStateCookie(
  value: string | null | undefined,
): { secret: string; next: string } | null {
  if (!value) return null;
  const dot = value.indexOf(".");
  if (dot < 1) return null;
  const secret = value.slice(0, dot);
  if (!/^[0-9a-f]{32,128}$/.test(secret)) return null;
  let next: string;
  try {
    next = decodeURIComponent(value.slice(dot + 1));
  } catch {
    return null;
  }
  return { secret, next: safeNext(next) };
}

/** One cookie's value from a `Cookie` header. */
export function cookieFrom(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return null;
}

/** Whether the state GitHub sent back is the one this flow started with, compared in constant time. */
export function stateMatches(expected: string, got: string | null | undefined): boolean {
  if (!got || got.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

/** A `Set-Cookie` header for the state cookie; `maxAge` 0 clears it. */
export function stateCookieHeader(value: string, maxAge: number, secure: boolean): string {
  return [
    `${stateCookieName(secure)}=${value}`,
    "Path=/",
    `Max-Age=${maxAge}`,
    "HttpOnly",
    // Lax: the cookie must come back on GitHub's top-level redirect to the callback.
    "SameSite=Lax",
    ...(secure ? ["Secure"] : []),
  ].join("; ");
}

/** What the page says for each outcome, once it is back. */
export function outcomeMessage(
  outcome: string | null | undefined,
): { ok: boolean; text: string } | null {
  if (outcome === "connected") return { ok: true, text: "GitHub connected." };
  if (outcome === "denied")
    return { ok: false, text: "GitHub was not connected: the request was cancelled on GitHub." };
  if (outcome === "failed")
    return {
      ok: false,
      text: "GitHub could not be connected. Try again, or paste a token instead.",
    };
  if (outcome === "unavailable")
    return {
      ok: false,
      text: "Connecting with GitHub is not set up on this site. Paste a token instead.",
    };
  return null;
}
