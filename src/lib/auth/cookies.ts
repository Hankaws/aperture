/**
 * The cookies sign-in sets, and how. Dependency-free, so the server config, account deletion and
 * the tests share one list.
 *
 * `__Host-` prefixed cookies: the browser REFUSES any same-named cookie that
 * carries a `Domain` attribute, so a sibling `*.grok.me` app cannot "toss" a
 * `Domain=.grok.me` cookie onto this app. `__Host-` requires Secure +
 * Path=/ + no Domain; Better Auth otherwise uses `__Secure-` (which permits
 * Domain), so we drop its auto prefix (`useSecureCookies: false`) and set
 * Secure + the names ourselves. (Browsers allow Secure cookies on
 * `http://localhost`, so local dev still works.)
 */
const own = (name: string) => ({ name: `__Host-grok-auth.${name}` });

export const AUTH_COOKIES = {
  useSecureCookies: false,
  defaultCookieAttributes: { secure: true, sameSite: "lax", path: "/" },
  cookies: {
    session_token: own("session_token"),
    session_data: own("session_data"),
    account_data: own("account_data"),
    dont_remember: own("dont_remember"),
    // While Google or X is open (`oauth-state.ts`).
    oauth_state: own("oauth_state"),
  },
} as const;
