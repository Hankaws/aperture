import { createFileRoute } from "@tanstack/react-router";

/**
 * Starts Connect with GitHub: a signed-in visitor is sent to GitHub's
 * approval screen with a fresh state, kept in a short-lived cookie with where
 * to come back to (`?next=`). The flow and its rules are in `lib/github/oauth.ts`.
 */
export const Route = createFileRoute("/api/github/connect")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const oauth = await import("@/lib/github/oauth");
        const url = new URL(request.url);
        const next = oauth.safeNext(url.searchParams.get("next"));
        const { githubOAuthConfig } = await import("@/lib/github/oauth.server");
        const config = githubOAuthConfig();
        if (!config)
          return Response.redirect(new URL(oauth.withOutcome(next, "unavailable"), url), 302);

        // The token is saved on the account: sign in first, back on the page that asked
        // (sign-in returns only to its own list of pages), and connect from there.
        const { requireUserId } = await import("@/lib/auth/verify.server");
        try {
          await requireUserId();
        } catch {
          const page = new URL(next, url).pathname;
          const after = ["/app", "/bot", "/chat", "/settings"].includes(page) ? page : "/bot";
          return Response.redirect(new URL(`/login?next=${after}`, url), 302);
        }

        const { env } = await import("@/lib/env.server");
        const site = env("BETTER_AUTH_URL") ?? url.origin;
        const redirectUri = new URL(oauth.GITHUB_CALLBACK_PATH, site).toString();
        const bytes = crypto.getRandomValues(new Uint8Array(24));
        const state = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
        return new Response(null, {
          status: 302,
          headers: {
            Location: oauth.authorizeUrl({ clientId: config.clientId, redirectUri, state }),
            "Set-Cookie": oauth.stateCookieHeader(
              oauth.stateCookieValue(state, next),
              oauth.STATE_MAX_AGE,
              new URL(site).protocol === "https:",
            ),
            "Cache-Control": "no-store",
          },
        });
      },
    },
  },
});
