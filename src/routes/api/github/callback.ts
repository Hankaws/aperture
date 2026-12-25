import { createFileRoute } from "@tanstack/react-router";

/**
 * Where GitHub sends the browser back after Connect with GitHub: the state
 * must fit this browser's cookie and the signed-in account, then the code is
 * traded for a token and the token saved on that account, as a pasted one is.
 * Every path ends back on the page that started it, with `?github=<outcome>`.
 */
export const Route = createFileRoute("/api/github/callback")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const oauth = await import("@/lib/github/oauth");
        const url = new URL(request.url);
        const { env } = await import("@/lib/env.server");
        const site = env("BETTER_AUTH_URL") ?? url.origin;
        const secure = new URL(site).protocol === "https:";
        const saved = oauth.readStateCookie(
          oauth.cookieFrom(request.headers.get("cookie"), oauth.stateCookieName(secure)),
        );
        const next = saved?.next ?? "/bot";
        // The state is used once, whatever happens next.
        const back = (outcome: Parameters<typeof oauth.withOutcome>[1]) =>
          new Response(null, {
            status: 302,
            headers: {
              Location: new URL(oauth.withOutcome(next, outcome), site).toString(),
              "Set-Cookie": oauth.stateCookieHeader("", 0, secure),
              "Cache-Control": "no-store",
            },
          });

        if (!saved) return back("failed");
        const { requireUserId } = await import("@/lib/auth/verify.server");
        let userId: string;
        try {
          userId = await requireUserId();
        } catch {
          return back("failed");
        }
        const expected = await oauth.stateFor(saved.secret, userId);
        if (!oauth.stateMatches(expected, url.searchParams.get("state"))) return back("failed");
        if (url.searchParams.get("error"))
          return back(url.searchParams.get("error") === "access_denied" ? "denied" : "failed");
        const code = url.searchParams.get("code");
        if (!code || code.length > 200) return back("failed");

        const { githubOAuthConfig, exchangeCode } = await import("@/lib/github/oauth.server");
        const config = githubOAuthConfig();
        if (!config) return back("unavailable");

        const redirectUri = new URL(oauth.GITHUB_CALLBACK_PATH, site).toString();
        const exchanged = await exchangeCode(config, code, redirectUri);
        if (!exchanged.ok) {
          console.error(`[github-connect] code exchange failed: ${exchanged.error}`);
          return back("failed");
        }
        const { storeGithubToken } = await import("@/lib/github/token-store.server");
        const stored = await storeGithubToken(userId, exchanged.token);
        if (!stored.ok) {
          console.error(`[github-connect] token not saved: ${stored.error}`);
          return back("failed");
        }
        return back("connected");
      },
    },
  },
});
