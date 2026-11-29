/**
 * Saving a GitHub token on an account, server-only: from the pasted-token
 * form (`saveGithubToken`) and from Connect with GitHub's callback
 * (`src/routes/api/github/callback.ts`). The token is checked against GitHub,
 * encrypted, and never sent back to a browser.
 */
import { cleanGithubToken } from "./roundtrip";

/** The account's settings row, made on first use. */
export async function ensureSettings(userId: string): Promise<void> {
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
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  await sql`
    update user_settings
    set github_token = ${encryptSecret(token)}, github_login = ${login}, updated_at = now()
    where user_id = ${userId}
  `;
  return { ok: true, login };
}
