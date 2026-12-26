/**
 * Shared LIVE-PREVIEW OAuth client (server-only — NEVER import from the client).
 *
 * The sandbox serves each live preview on a dynamic `https://*.grok-sandbox.com`
 * URL, which can't be pre-registered per app. The broker instead exposes ONE
 * shared "preview" client. Before rollout verify it accepts
 * `https://*.grok-sandbox.com/api/auth/callback/*`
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
 * `https://<preview-host>/api/auth/callback/...` the broker must allow.
 */
export const PREVIEW_ALLOWED_HOSTS = ["*.grok-sandbox.com"] as const;

/**
 * Local `npm run dev` (port 8080 contract). Browsers may send Origin as any of
 * these for the same server — trusting only `localhost` rejects `127.0.0.1` and
 * breaks email/password with "Invalid origin".
 */
const LOCAL_DEV_ORIGINS = ["http://localhost:8080", "http://127.0.0.1:8080", "http://[::1]:8080"];

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Whether an address is this machine's own. False for one that is missing or no URL. */
export function isLoopback(url: string | undefined): boolean {
  try {
    return LOOPBACK_HOSTS.has(new URL(url ?? "").hostname);
  } catch {
    return false;
  }
}

/**
 * Origins Better Auth accepts on credentialed POSTs (sign-up/sign-in, etc.) and
 * may send a browser back to. Missing entries here surface as FORBIDDEN "Invalid
 * origin". With a public address (`BETTER_AUTH_URL`) that is the only one: what
 * runs on a visitor's own machine is not this app.
 */
export function trustedOrigins(baseURL: string | undefined): string[] {
  if (baseURL) return isLoopback(baseURL) ? [baseURL, ...LOCAL_DEV_ORIGINS] : [baseURL];
  return [
    // Host wildcards (matched against Origin's host)
    ...PREVIEW_ALLOWED_HOSTS,
    // Full-origin wildcards (matched against Origin)
    ...PREVIEW_ALLOWED_HOSTS.flatMap((host) => [`https://${host}`, `http://${host}`]),
    ...LOCAL_DEV_ORIGINS,
  ];
}
