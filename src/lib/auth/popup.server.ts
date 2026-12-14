/**
 * Live-preview sign-in popup — server-only (NEVER import from the client).
 *
 * The sandbox preview runs the app in a partitioned iframe, so OAuth must happen
 * in a top-level popup (first-party cookies). This handler is the ENTIRE popup
 * document — no React shell:
 *
 *   Phase 1 (`?providerId=…`): start OAuth server-side and 302 straight to the
 *     broker / upstream login page. The popup never paints the app.
 *   Phase 2 (`?done=1`): after the broker round-trip, emit a tiny HTML page that
 *     posts the session token to the opener and closes. No SPA hydrate, no
 *     server-fn round-trip.
 *
 * Wired automatically by the Vite `authPopupPlugin` in `vite.config.ts` during
 * `npm run dev` (live preview). Do NOT create `src/routes/auth/popup.tsx` — a
 * React route here paints the full app shell in the popup. The opener lives in
 * `client.ts` (`signIn` → `openSignInPopup`).
 */
import { auth, SESSION_TOKEN_COOKIE } from "./server";
import { SignInWindow, type SignInWindowMessage } from "./sign-in-window";

/** Message shape the popup posts to the opener (see `sign-in-window.ts`). */
type PopupMessage = SignInWindowMessage;

/**
 * Where this handler is mounted, and whether the finish page may carry the
 * session token. The live preview (`/auth/popup`, Vite plugin) needs the token
 * because its iframe cannot read cookies. The deployed site
 * (`/api/sign-in-window`) never puts it in the page: the session is an HttpOnly
 * cookie the opener already shares.
 */
export type AuthPopupOptions = { selfPath: string; includeToken: boolean };

const PREVIEW_POPUP: AuthPopupOptions = { selfPath: "/auth/popup", includeToken: true };

/**
 * Handle `GET /auth/popup`. Invoked by the Vite `authPopupPlugin` (dev / live
 * preview). Do not re-export this from a React route file.
 */
export async function handleAuthPopupRequest(
  request: Request,
  options: AuthPopupOptions = PREVIEW_POPUP,
): Promise<Response> {
  const url = new URL(request.url);
  const done = url.searchParams.get("done") === "1";
  // Deployed only: where the window itself goes if it has no opener to report to.
  const next = options.includeToken ? null : SignInWindow.safeNext(url.searchParams.get("next"));

  if (done) {
    // Better Auth appends `error=<code>` to the `failed=1` error callback below.
    const errored = url.searchParams.has("failed") || url.searchParams.has("error");
    const code = url.searchParams.getAll("error").filter((v) => v && v !== "1").pop() ?? "sign_in_failed";
    const message = SignInWindow.finishMessage(
      errored ? code : null,
      errored ? null : readCookie(request, SESSION_TOKEN_COOKIE),
      options.includeToken,
    );
    const fallback =
      next === null
        ? null
        : message.ok
          ? next
          : SignInWindow.errorDestination("/login", message.error ?? "sign_in_failed");
    return new Response(completionHtml(message, fallback), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        // Never cache a page that embeds a session token.
        "cache-control": "no-store",
      },
    });
  }

  const providerId = url.searchParams.get("providerId")?.trim();
  if (!providerId) {
    return new Response("Missing providerId", {
      status: 400,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }

  // Stay first-party for the callback so the session cookie lands in THIS popup.
  const back = new URL(options.selfPath, url.origin);
  back.searchParams.set("done", "1");
  if (next !== null) back.searchParams.set("next", next);
  try {
    const apiRes = await auth.api.signInWithOAuth2({
      body: {
        providerId,
        callbackURL: back.href,
        errorCallbackURL: `${back.href}&failed=1`,
      },
      // Forward the preview host so Better Auth derives the correct baseURL /
      // redirect_uri for the dynamic `*.grok-sandbox.com` origin.
      headers: request.headers,
      asResponse: true,
    });

    if (!apiRes.ok) {
      const detail = await apiRes.text().catch(() => "");
      return completionResponse({
        source: "grok-auth-popup",
        ok: false,
        token: null,
        error: detail || `oauth_init_failed_${apiRes.status}`,
      });
    }

    const body = (await apiRes.json().catch(() => null)) as {
      url?: string;
    } | null;
    const location = body?.url;
    if (!location) {
      return completionResponse({
        source: "grok-auth-popup",
        ok: false,
        token: null,
        error: "oauth_init_missing_url",
      });
    }

    // 302 to the broker (which headlessly forwards to Google/X). Forward any
    // Set-Cookie (OAuth state / PKCE) so the callback can complete in this popup.
    const headers = new Headers({ location, "cache-control": "no-store" });
    for (const cookie of apiRes.headers.getSetCookie()) {
      headers.append("set-cookie", cookie);
    }
    return new Response(null, { status: 302, headers });
  } catch (err) {
    const message = err instanceof Error ? err.message : "oauth_init_threw";
    return completionResponse({
      source: "grok-auth-popup",
      ok: false,
      token: null,
      error: message,
    });
  }
}

function completionResponse(message: PopupMessage): Response {
  return new Response(completionHtml(message), {
    status: 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

/** Minimal HTML: postMessage the token to the opener and close. No React. */
function completionHtml(message: PopupMessage, fallback: string | null = null): string {
  // JSON is safe inside a <script type="application/json"> block; the inline
  // script only reads it. Avoids escaping pitfalls of embedding in JS source.
  const payload = JSON.stringify(message).replace(/</g, "\\u003c");
  const fallbackJson = JSON.stringify(fallback).replace(/</g, "\\u003c");
  const channelJson = JSON.stringify(SignInWindow.CHANNEL);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Signing in…</title>
<style>
  html,body{margin:0;min-height:100%;background:#0b0b0c;color:#a1a1aa;
    font:14px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
  main{min-height:100vh;display:grid;place-items:center;padding:1.5rem;text-align:center}
</style>
</head>
<body>
<main><p>Signing you in…</p></main>
<script type="application/json" id="grok-auth-popup-msg">${payload}</script>
<script type="application/json" id="grok-auth-popup-next">${fallbackJson}</script>
<script>
(function () {
  var el = document.getElementById("grok-auth-popup-msg");
  var msg = { source: "grok-auth-popup", token: null };
  try { if (el && el.textContent) msg = JSON.parse(el.textContent); } catch (e) {}
  var next = null;
  try { var n = document.getElementById("grok-auth-popup-next"); if (n && n.textContent) next = JSON.parse(n.textContent); } catch (e) {}
  var told = false;
  try {
    if (window.opener) { window.opener.postMessage(msg, window.location.origin); told = true; }
  } catch (e) {}
  if (told || typeof next !== "string") { try { window.close(); } catch (e) {} return; }
  // No opener (X's login page cuts it off, some in-app browsers drop it): tell the
  // tab that started sign-in over a same-origin channel, without the token. If no
  // tab answers, finish in this window instead of hanging.
  var finish = function () { window.location.replace(next); };
  if (typeof BroadcastChannel === "undefined") { finish(); return; }
  var ch = new BroadcastChannel(${channelJson});
  var timer = setTimeout(function () { ch.close(); finish(); }, 1500);
  ch.onmessage = function (e) {
    if (!e.data || e.data.source !== "grok-auth-ack") return;
    clearTimeout(timer); ch.close();
    try { window.close(); } catch (err) {}
    setTimeout(finish, 300);
  };
  ch.postMessage({ source: msg.source, ok: msg.ok, token: null, error: msg.error });
})();
</script>
</body>
</html>`;
}

/** Read a single cookie value from the request (handles `=` inside values). */
function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    if (trimmed.slice(0, eq) !== name) continue;
    const raw = trimmed.slice(eq + 1);
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}
