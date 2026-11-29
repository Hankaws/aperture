/**
 * Shared LIVE-PREVIEW OAuth client (server-only — NEVER import from the client).
 *
 * The sandbox serves each live preview on a dynamic `https://*.grok-sandbox.com`
 * URL, which can't be pre-registered per app. The broker instead exposes ONE
 * shared "preview" client that accepts any
 * `https://*.grok-sandbox.com/api/auth/oauth2/callback/*`
 * (broker: `app-builder-deployer/auth/src/preview-oauth.ts`).
 *
 * The preview client secret is read from `GROK_PREVIEW_CLIENT_SECRET` (the same
 * name the broker uses). It is not stored in source. When that variable is
 * unset, preview sign-in stays off; the app does not crash. Deployed apps keep
 * using the per-app `GROK_AUTH_*` the deployer injects, which override these
 * (see `server.ts`).
 *
 * `GROK_PREVIEW_CLIENT_ID` defaults to `grok_preview` when unset.
 */
const env = (key: string): string | undefined => {
  const value = process.env[key]?.trim();
  return value ? value : undefined;
};

/** Public client id for the broker's shared preview client. Not a secret. */
export const PREVIEW_CLIENT_ID_DEFAULT = "grok_preview";

export function previewClientId(): string {
  return env("GROK_PREVIEW_CLIENT_ID") ?? PREVIEW_CLIENT_ID_DEFAULT;
}

/** Shared preview client secret, or `undefined` when it is not configured. */
export function previewClientSecret(): string | undefined {
  return env("GROK_PREVIEW_CLIENT_SECRET");
}

/** The shared auth broker issuer (OIDC discovery lives under it). */
export const GROK_ISSUER_DEFAULT = "https://auth.grok.me";

/**
 * Host patterns whose callbacks the preview client accepts. Better Auth derives
 * the live preview's real origin from the request host and validates it against
 * this list (wildcard-matched), so the OAuth `redirect_uri` becomes the concrete
 * `https://<preview-host>/api/auth/oauth2/callback/...` the broker allows.
 */
export const PREVIEW_ALLOWED_HOSTS = ["*.grok-sandbox.com"] as const;
