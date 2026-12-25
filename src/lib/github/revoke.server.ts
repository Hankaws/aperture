/**
 * Letting go of an account's GitHub token, server-only. GitHub ends a token only for the app it
 * was made for, so Aperture can end one that Connect with GitHub brought. One that the person
 * made there and pasted works until they delete it, and the page tells them so.
 */
import type { GithubOAuthConfig } from "./oauth.server.ts";
import type { TokenLeft } from "./token-left.ts";

type Query = { query<T>(text: string, params?: unknown[]): Promise<T[]> };

/** Given to an app on GitHub's approval screen, not made by a person. */
const FOR_AN_APP = /^gh[ou]_/;

const HEADERS = {
  Accept: "application/vnd.github+json",
  "User-Agent": "aperture-editor",
  "X-GitHub-Api-Version": "2022-11-28",
};

/** Nobody waits longer than this for GitHub: the account has let go of the token already. */
const PATIENCE = 5_000;

/**
 * Puts a sealed token on the account, or none, and returns the sealed one it takes the place of.
 * In one statement, so that of two at once each gets the token it took, and none is forgotten.
 */
export async function swapToken(
  sql: Query,
  userId: string,
  sealed: string | null,
  login: string | null,
): Promise<string | null> {
  const [row] = await sql.query<{ was: string | null }>(
    `with held as (
       select user_id, github_token from user_settings where user_id = $1 for update
     )
     update user_settings set github_token = $2, github_login = $3, updated_at = now()
     from held where user_settings.user_id = held.user_id
     returning held.github_token as was`,
    [userId, sealed, login],
  );
  return row?.was ?? null;
}

/** Ends the token on GitHub, if this site's app may. Never throws. */
export async function endToken(token: string, app: GithubOAuthConfig | null): Promise<boolean> {
  if (!app || !FOR_AN_APP.test(token)) return false;
  const signedAs = Buffer.from(`${app.clientId}:${app.clientSecret}`).toString("base64");
  try {
    const res = await fetch(
      `https://api.github.com/applications/${encodeURIComponent(app.clientId)}/token`,
      {
        method: "DELETE",
        redirect: "manual",
        headers: {
          ...HEADERS,
          "Content-Type": "application/json",
          Authorization: `Basic ${signedAs}`,
        },
        body: JSON.stringify({ access_token: token }),
        signal: AbortSignal.timeout(PATIENCE),
      },
    );
    return res.status === 204;
  } catch {
    return false;
  }
}

/** What the token's owner has to end on GitHub: nothing when GitHub no longer takes it. Never throws. */
export async function tokenLeft(token: string): Promise<TokenLeft | null> {
  try {
    const res = await fetch("https://api.github.com/user", {
      redirect: "manual",
      headers: { ...HEADERS, Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(PATIENCE),
    });
    if (res.status === 401) return null;
  } catch {
    // It may still work, so its owner is told.
  }
  if (FOR_AN_APP.test(token)) return "app";
  return token.startsWith("github_pat_") ? "fine-grained" : "classic";
}
