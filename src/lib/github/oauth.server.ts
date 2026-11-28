/**
 * Connect with GitHub, server-only: the OAuth app's id and secret from the
 * environment, and the trade of GitHub's one-time code for a token. With
 * either value missing the flow is off, and the pages offer the pasted token
 * alone (`oauth.ts` has the rest of the flow).
 */
import { env } from "@/lib/env.server";

export type GithubOAuthConfig = { clientId: string; clientSecret: string };

/** The OAuth app, when this deployment has one (GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET). */
export function githubOAuthConfig(): GithubOAuthConfig | null {
  const clientId = env("GITHUB_CLIENT_ID");
  const clientSecret = env("GITHUB_CLIENT_SECRET");
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** GitHub's token for a code from the callback, or why there is none. */
export async function exchangeCode(
  config: GithubOAuthConfig,
  code: string,
  redirectUri: string,
): Promise<{ ok: true; token: string } | { ok: false; error: string }> {
  let res: Response;
  try {
    res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "User-Agent": "aperture-editor",
      },
      body: JSON.stringify({
        client_id: config.clientId,
        client_secret: config.clientSecret,
        code,
        redirect_uri: redirectUri,
      }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, error: "Could not reach GitHub." };
  }
  const body = (await res.json().catch(() => ({}))) as { access_token?: unknown; error?: unknown };
  if (res.status !== 200 || typeof body.access_token !== "string" || !body.access_token)
    return {
      ok: false,
      error: typeof body.error === "string" ? body.error : `GitHub returned ${res.status}.`,
    };
  return { ok: true, token: body.access_token };
}
