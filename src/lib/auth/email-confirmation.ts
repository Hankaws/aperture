import { createHash, randomBytes } from "node:crypto";

/** `(text, params) => rows`, satisfied by `getSql().query` and a bare PGlite in tests. */
export type Query = (text: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

export type ConfirmResult =
  | { ok: true; userId: string; email: string }
  | { ok: false; reason: "invalid" | "expired" | "used" };

export type ResendDecision = { ok: true } | { ok: false; retryAfterSeconds: number };

/**
 * Email confirmation for email/password accounts (`migrations/0023_*`).
 *
 * An account that signed up with a password, has not confirmed its address and
 * is not one of the accounts grandfathered by the migration gets no session:
 * `needsConfirmation` is what the sign-in gate and `getSessionUser` ask. An
 * account with no password (Google, X, the Grok gate) never needs one, whatever
 * its provider says about the email: X's addresses are synthetic.
 *
 * Links carry a random token; the table stores its SHA-256, so a read of the
 * table does not yield working links. A link works once and for `TOKEN_TTL_MS`.
 */
export class EmailConfirmation {
  static readonly TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
  /** Shortest wait between two emails to one account. */
  static readonly RESEND_INTERVAL_MS = 60 * 1000;
  /** Most emails one account gets in `RESEND_WINDOW_MS`. */
  static readonly RESEND_MAX_PER_WINDOW = 5;
  static readonly RESEND_WINDOW_MS = 24 * 60 * 60 * 1000;
  /** Better Auth's path for the confirmation link, under `/api/auth`. */
  static readonly CONFIRM_PATH = "/email-confirmation/confirm";
  static readonly RESEND_PATH = "/email-confirmation/resend";

  static hashToken(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex");
  }

  static confirmUrl(authBaseUrl: string, token: string): string {
    return `${authBaseUrl.replace(/\/+$/, "")}${EmailConfirmation.CONFIRM_PATH}?token=${encodeURIComponent(token)}`;
  }

  /** True when this account may not have a session until it confirms its email. */
  static async needsConfirmation(query: Query, userId: string): Promise<boolean> {
    const rows = await query(
      `select 1 from "user" u
        where u."id" = $1
          and u."emailVerified" = false
          and exists (select 1 from "account" a where a."userId" = u."id" and a."providerId" = 'credential')
          and not exists (select 1 from email_confirmation_exempt e where e.user_id = u."id")`,
      [userId],
    );
    return rows.length > 0;
  }

  /** Accounts already seen to need no confirmation. An account never goes back to needing one. */
  private static readonly cleared = new Set<string>();

  /**
   * Whether a session for this user may be used. Sessions are refused at
   * creation already; this is the second lock, for any session that exists
   * anyway. Confirmed users cost no query, and others only until they pass.
   */
  static async sessionAllowed(
    query: Query,
    user: { id: string; emailVerified?: boolean | null },
  ): Promise<boolean> {
    if (user.emailVerified === true || EmailConfirmation.cleared.has(user.id)) return true;
    if (await EmailConfirmation.needsConfirmation(query, user.id)) return false;
    if (EmailConfirmation.cleared.size > 10_000) EmailConfirmation.cleared.clear();
    EmailConfirmation.cleared.add(user.id);
    return true;
  }

  /** Whether another email may go to this account now, and if not, how long until it may. */
  static async resendDecision(
    query: Query,
    userId: string,
    now = new Date(),
  ): Promise<ResendDecision> {
    const since = new Date(now.getTime() - EmailConfirmation.RESEND_WINDOW_MS);
    const rows = await query(
      `select created_at from email_confirmation_tokens
        where user_id = $1 and created_at > $2
        order by created_at desc`,
      [userId, since.toISOString()],
    );
    const sent = rows.map((row) => new Date(row.created_at as string | Date).getTime());
    if (sent.length > 0) {
      const wait = sent[0]! + EmailConfirmation.RESEND_INTERVAL_MS - now.getTime();
      if (wait > 0) return { ok: false, retryAfterSeconds: Math.ceil(wait / 1000) };
    }
    if (sent.length >= EmailConfirmation.RESEND_MAX_PER_WINDOW) {
      const oldest = sent[EmailConfirmation.RESEND_MAX_PER_WINDOW - 1]!;
      const wait = oldest + EmailConfirmation.RESEND_WINDOW_MS - now.getTime();
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
    }
    return { ok: true };
  }

  /** A new link's token for this account. Only its hash is saved. */
  static async issue(
    query: Query,
    user: { id: string; email: string },
    now = new Date(),
  ): Promise<{ token: string; expiresAt: Date }> {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = new Date(now.getTime() + EmailConfirmation.TOKEN_TTL_MS);
    await query(
      `insert into email_confirmation_tokens (token_hash, user_id, email, expires_at, created_at)
       values ($1, $2, $3, $4, $5)`,
      [
        EmailConfirmation.hashToken(token),
        user.id,
        user.email.toLowerCase(),
        expiresAt.toISOString(),
        now.toISOString(),
      ],
    );
    return { token, expiresAt };
  }

  /**
   * Use a link's token: once, before it expires, and only for the address it
   * was sent to. Success marks the account's email confirmed and spends every
   * other link it was sent.
   */
  static async confirm(query: Query, token: string, now = new Date()): Promise<ConfirmResult> {
    if (!token || token.length > 200) return { ok: false, reason: "invalid" };
    const hash = EmailConfirmation.hashToken(token);
    const spent = await query(
      `update email_confirmation_tokens set used_at = $2
        where token_hash = $1 and used_at is null and expires_at > $2
        returning user_id, email`,
      [hash, now.toISOString()],
    );
    const row = spent[0];
    if (!row) {
      const found = await query(
        `select used_at from email_confirmation_tokens where token_hash = $1`,
        [hash],
      );
      if (found.length === 0) return { ok: false, reason: "invalid" };
      return { ok: false, reason: found[0]!.used_at ? "used" : "expired" };
    }
    const userId = String(row.user_id);
    const email = String(row.email);
    const updated = await query(
      `update "user" set "emailVerified" = true, "updatedAt" = $3
        where "id" = $1 and lower("email") = $2
        returning "id"`,
      [userId, email, now.toISOString()],
    );
    if (updated.length === 0) return { ok: false, reason: "invalid" };
    await query(
      `update email_confirmation_tokens set used_at = $2 where user_id = $1 and used_at is null`,
      [userId, now.toISOString()],
    );
    return { ok: true, userId, email };
  }
}
