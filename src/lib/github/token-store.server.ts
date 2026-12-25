/**
 * Saving a GitHub token on an account, server-only: from the pasted-token
 * form (`saveGithubToken`) and from Connect with GitHub's callback
 * (`src/routes/api/github/callback.ts`). The token is checked against GitHub,
 * encrypted, and never sent back to a browser. One the account lets go of is
 * ended on GitHub where Aperture can (`revoke.server.ts`).
 */
import { githubOAuthConfig } from "./oauth.server";
import { endToken, swapToken, tokenLeft } from "./revoke.server";
import { cleanGithubToken } from "./roundtrip";
import type { TokenLeft } from "./token-left";

/** The account's settings row, made on first use. */
async function ensureSettings(userId: string): Promise<void> {
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const month = new Date().toISOString().slice(0, 7);
  await sql`
    insert into user_settings (user_id, plan, usage_month, model_source)
    values (${userId}, 'hobby', ${month}, 'hosted')
    on conflict (user_id) do nothing
  `;
}

/** Checks the token with GitHub and keeps it, encrypted, on the account. */
export async function storeGithubToken(
  userId: string,
  raw: string,
): Promise<{ ok: true; login: string } | { ok: false; error: string }> {
  const token = cleanGithubToken(raw);
  if (!token) return { ok: false, error: "That does not look like a GitHub token." };
  let res: Response;
  try {
    res = await fetch("https://api.github.com/user", {
      redirect: "manual",
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "aperture-editor",
        "X-GitHub-Api-Version": "2022-11-28",
        Authorization: `Bearer ${token}`,
      },
    });
  } catch {
    return { ok: false, error: "Could not reach GitHub." };
  }
  if (res.status === 401) return { ok: false, error: "GitHub rejected that token." };
  if (res.status !== 200) return { ok: false, error: `GitHub returned ${res.status}.` };
  const body = (await res.json().catch(() => ({}))) as { login?: unknown };
  const login = typeof body.login === "string" ? body.login : "";
  if (!login) return { ok: false, error: "GitHub did not return an account." };
  const { encryptSecret } = await import("@/lib/security/secrets.server");
  await ensureSettings(userId);
  const before = await swap(userId, encryptSecret(token), login);
  if (before && before !== token) await endGithubToken(before);
  return { ok: true, login };
}

/** Takes the token off the account, and ends it on GitHub or says what its owner has to end there. */
export async function dropGithubToken(userId: string): Promise<TokenLeft | null> {
  const token = await swap(userId, null, null);
  if (!token || (await endGithubToken(token))) return null;
  return tokenLeft(token);
}

/** Ends a token no account holds any more, where Aperture can. */
export const endGithubToken = (token: string) => endToken(token, githubOAuthConfig());

/** `swapToken` on this site's database: the token that was there, opened. */
async function swap(userId: string, sealed: string | null, login: string | null) {
  const { decryptSecret } = await import("@/lib/security/secrets.server");
  const { getSql } = await import("@/lib/db");
  return decryptSecret(await swapToken(await getSql(), userId, sealed, login));
}
