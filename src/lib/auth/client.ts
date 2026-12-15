import { genericOAuthClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import { runPreSignInSignOut, runSignOut } from "../../../scripts/sign-out-plan.mjs";
import { GROK_PROVIDERS } from "./providers";
import { LocalUserData } from "./local-user-data";
import { SignInWindow, type SignInWindowPhase, type SignInWindowWatch } from "./sign-in-window";

/**
 * Better Auth client for this React SPA (browser-side).
 *
 * Talks to this app's OWN Better Auth at same-origin `/api/auth/*`. In the live
 * preview the app is an embedded iframe with PARTITIONED cookies, so after a
 * popup sign-in it can't read the session cookie — it authenticates with a
 * bearer token instead (captured from the popup, see `signIn`). The `onRequest`
 * hook attaches that token when present; when deployed (cookie auth) no token
 * is stored, so nothing changes.
 *
 * To sign out call `signOut()` below, NOT `authClient.signOut()`: the raw call
 * leaves the bearer token in place, and `onRequest` keeps re-attaching it, so
 * the visitor stays signed in.
 */
export const authClient = createAuthClient({
  plugins: [genericOAuthClient()],
  fetchOptions: {
    onRequest(ctx) {
      const token = getBearerToken();
      if (token) ctx.headers.set("Authorization", `Bearer ${token}`);
      return ctx;
    },
  },
});

/**
 * True when sign-in UI should be shown — i.e. whenever `VITE_AUTH_ENABLED` is
 * not `"false"`. The repo sets it to `"false"`
 * (`.grok/app-env.json`), which selects the dev user (see `use-current-user`);
 * with the key removed, sign-in is real in preview (baked preview client) and
 * when deployed (injected per-app client).
 */
export const authEnabled = import.meta.env.VITE_AUTH_ENABLED !== "false";

/** The upstream providers to render sign-in buttons for. */
export { GROK_PROVIDERS };

// The embedded preview iframe has partitioned cookies, so we keep the session's
// bearer token in sessionStorage and attach it to every Better Auth request (and
// to server functions, via `@/lib/auth/middleware`). Empty everywhere except the
// preview after a popup sign-in, so the cookie path is untouched elsewhere.
const BEARER_KEY = "grok-auth.bearer-token";

/** The stored preview bearer token, or null. */
export function getBearerToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(BEARER_KEY);
  } catch {
    return null;
  }
}

function setBearerToken(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token) window.sessionStorage.setItem(BEARER_KEY, token);
    else window.sessionStorage.removeItem(BEARER_KEY);
  } catch {
    /* storage unavailable — ignore */
  }
}

/**
 * The sandbox live preview runs this app inside an iframe on a `*.grok-sandbox.com`
 * host, where a full-page redirect to the broker can't work — so sign-in uses a
 * popup there and a normal redirect everywhere else.
 */
function inLivePreview(): boolean {
  return (
    typeof window !== "undefined" &&
    window.location.hostname.endsWith(".grok-sandbox.com")
  );
}


/**
 * Start sign-in with one upstream provider (`providerId` from `GROK_PROVIDERS`),
 * federating through the Grok auth broker.
 *
 * - **Live preview** (`*.grok-sandbox.com` iframe): opens a POPUP to
 *   `/auth/popup`, served by the template Vite plugin (see `vite.config.ts` +
 *   `popup.server.ts`) — 302s to the broker/upstream login (no app chrome) and,
 *   on return, posts the session bearer token back. We store it and refresh the
 *   session; no top-level navigation of the iframe to the broker.
 * - **Deployed** (and local non-iframe): a sign-in window on `/api/sign-in-window`.
 *   The window is never reloaded while sign-in is under way; near the broker's
 *   5-minute limit `SignInNotices` offers the person a Restart (see `./sign-in-window`).
 *   If pop-ups are blocked, a normal full-page redirect into the broker.
 *
 * Either way it clears any existing local session FIRST so switching providers
 * actually switches identity.
 */
export async function signIn(
  providerId: string,
  opts: { callbackURL?: string; errorCallbackURL?: string } = {},
): Promise<void> {
  const callbackURL = opts.callbackURL ?? "/";
  const errorCallbackURL = opts.errorCallbackURL ?? "/";

  // Open the popup SYNCHRONOUSLY on the user gesture — before any await
  // (including signOut). Awaiting first drops user-gesture privilege in some
  // browsers when the opener is a cross-origin live-preview iframe.
  const popup = inLivePreview() ? openSignInPopup(providerId) : null;
  // Deployed: a blank window now, pointed at sign-in once the old session is gone
  // (see `./sign-in-window`). Null when pop-ups are blocked: the full-page
  // redirect below still works, it just can't warn before the broker's state
  // runs out.
  const signInWindow = inLivePreview() ? null : openBlankSignInWindow();

  // Clear any prior session so switching providers actually switches identity.
  // Bounded because the popup is already open — a request that never settles
  // would leave it hanging — but bounded PER ENVIRONMENT: only the server can
  // end a deployed session, so cutting it short at the preview's 1.5s would
  // start OAuth with the old session still live.
  await runPreSignInSignOut({
    livePreview: inLivePreview(),
    hasBearer: Boolean(getBearerToken()),
    requestSignOut: () => authClient.signOut(),
    clearToken: () => setBearerToken(null),
  });

  if (inLivePreview()) {
    if (!popup) throw new Error("Pop-up blocked — allow pop-ups for sign-in");
    const token = await waitForPopupToken(popup);
    if (!token) throw new Error("Sign-in was cancelled or failed");
    setBearerToken(token);
    // Refresh the client session store with the bearer attached (onRequest).
    // Avoid a full iframe reload when we're already on the destination — that
    // reload was the slow "still loading after the popup closed" feeling.
    try {
      await authClient.getSession();
    } catch {
      /* session store will recover on next useSession fetch */
    }
    if (typeof window !== "undefined") {
      const dest = new URL(callbackURL, window.location.origin);
      const here = window.location;
      if (dest.origin !== here.origin || dest.pathname !== here.pathname || dest.search !== here.search) {
        window.location.href = callbackURL;
      }
    }
    return;
  }

  if (signInWindow) {
    await runSignInWindow(signInWindow, providerId, callbackURL, errorCallbackURL);
    return;
  }

  const { data, error } = await authClient.signIn.oauth2({
    providerId,
    callbackURL,
    errorCallbackURL,
  });
  if (error) throw new Error(error.message ?? "Sign-in failed");
  if (data?.url) window.location.href = data.url;
}

/**
 * Open `/auth/popup` in a new window. Must run synchronously inside the click
 * handler (no await before this). The path is served by the template Vite
 * plugin (`authPopupPlugin` in vite.config.ts) — NOT by a React route.
 *
 * Opens the real URL directly (not about:blank → assign). From a cross-origin
 * iframe the about:blank dance often fails on the first click and the window
 * ends up showing the app shell.
 */
function openSignInPopup(providerId: string): Window | null {
  const origin = window.location.origin;
  const url = `${origin}/auth/popup?providerId=${encodeURIComponent(providerId)}`;
  // Unique name per attempt so a prior attempt stuck on the SPA is not reused.
  const name = `grok-signin-${Date.now()}`;
  return window.open(url, name, "popup,width=500,height=650");
}

const SIGN_IN_WINDOW_FEATURES = "popup,width=500,height=650";

/** A blank top-level window, opened on the click so pop-up blockers allow it. */
function openBlankSignInWindow(): Window | null {
  if (typeof window === "undefined" || window.self !== window.top) return null;
  return window.open("about:blank", `grok-signin-${Date.now()}`, SIGN_IN_WINDOW_FEATURES);
}

/** What the starting tab shows when the sign-in window's start is about to expire, or has. */
export type SignInNotice = {
  phase: Exclude<SignInWindowPhase, "fresh">;
  message: string;
  /** Run only from the Restart button's click: it may open a new window. */
  restart: () => void;
};

/**
 * The one sign-in window being watched, and its notice for the page. A React
 * view reads it with `useSyncExternalStore(SignInNotices.subscribe, SignInNotices.current)`.
 */
export class SignInNotices {
  private static notice: SignInNotice | null = null;
  private static readonly listeners = new Set<() => void>();
  private static watching: SignInWindowWatch | null = null;

  static current = (): SignInNotice | null => SignInNotices.notice;

  static subscribe = (listener: () => void): (() => void) => {
    SignInNotices.listeners.add(listener);
    return () => void SignInNotices.listeners.delete(listener);
  };

  static set(notice: SignInNotice | null): void {
    SignInNotices.notice = notice;
    for (const listener of SignInNotices.listeners) listener();
  }

  /** Track a new watch, cancelling the one a previous click started. */
  static replace(watch: SignInWindowWatch | null): void {
    if (SignInNotices.watching && SignInNotices.watching !== watch) SignInNotices.watching.cancel();
    SignInNotices.watching = watch;
    SignInNotices.set(null);
  }
}

/**
 * Deployed sign-in in its own window: start it, warn in this page before the
 * broker's 5-minute state runs out, and follow the result here. The window is
 * only sent to a fresh start by the person's Restart click.
 */
async function runSignInWindow(
  popup: Window,
  providerId: string,
  callbackURL: string,
  errorCallbackURL: string,
): Promise<void> {
  const origin = window.location.origin;
  const startUrl = (attempt: number) => SignInWindow.startUrl(origin, providerId, callbackURL, attempt);
  let current = popup;
  popup.location.replace(startUrl(1));
  // Runs on the Restart click, so opening a new window is allowed: the old one is
  // reused when it can still be reached, else (closed, or cut off by X) a new one.
  const restart = () => {
    const next = current.closed
      ? window.open("about:blank", `grok-signin-${Date.now()}`, SIGN_IN_WINDOW_FEATURES)
      : current;
    if (!next) {
      // Pop-ups blocked now: restart as a full-page redirect.
      SignInNotices.replace(null);
      void authClient.signIn
        .oauth2({ providerId, callbackURL, errorCallbackURL })
        .then(({ data }) => {
          if (data?.url) window.location.href = data.url;
        });
      return;
    }
    current = next;
    watch.restart(next);
    try {
      next.focus();
    } catch {
      /* cross-origin focus can throw in some browsers */
    }
  };
  const watch = SignInWindow.watch(popup, {
    origin,
    startUrl,
    onPhase: (phase) => {
      if (SignInNotices.current() === null && phase === "fresh") return;
      SignInNotices.set(
        phase === "fresh" ? null : { phase, message: SignInWindow.NOTICES[phase] ?? "", restart },
      );
    },
    peek: () => {
      try {
        return current.location.href;
      } catch {
        return null;
      }
    },
    clock: {
      now: () => Date.now(),
      every: (fn, ms) => {
        const id = window.setInterval(fn, ms);
        return () => window.clearInterval(id);
      },
      onMessage: (fn) => {
        const handler = (event: MessageEvent) => fn(event.origin, event.data);
        window.addEventListener("message", handler);
        // Same-origin only by construction; used when X's opener policy cut the window off.
        const channel = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(SignInWindow.CHANNEL);
        if (channel)
          channel.onmessage = (event: MessageEvent) => {
            if (!SignInWindow.parseMessage(event.data)) return;
            channel.postMessage(SignInWindow.ACK);
            fn(origin, event.data);
          };
        return () => {
          window.removeEventListener("message", handler);
          channel?.close();
        };
      },
    },
  });
  SignInNotices.replace(watch);
  const result = await watch.result;
  if (result.kind === "cancelled") return;
  SignInNotices.replace(null);
  if (result.kind === "signed-in") window.location.href = callbackURL;
  else if (result.kind === "failed")
    window.location.href = SignInWindow.errorDestination(errorCallbackURL, result.error);
  // "closed": the person shut the window; stay put so they can pick again.
}

/**
 * Wait for the popup's completion page to postMessage the session bearer (or
 * for the user to dismiss the popup).
 */
function waitForPopupToken(popup: Window): Promise<string | null> {
  return new Promise((resolve) => {
    const origin = window.location.origin;
    let settled = false;
    let closeTimer: number | undefined;
    const settle = (token: string | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(token);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== origin) return;
      const data = SignInWindow.parseMessage(event.data);
      if (!data) return;
      settle(data.token);
    };
    // Fallback when the user dismisses the popup. Grace period lets the
    // completion page's postMessage win over a racing `popup.closed`.
    const pollTimer = window.setInterval(() => {
      if (!popup.closed) return;
      window.clearInterval(pollTimer);
      closeTimer = window.setTimeout(() => settle(null), 400);
    }, 300);
    function cleanup() {
      window.clearInterval(pollTimer);
      if (closeTimer !== undefined) window.clearTimeout(closeTimer);
      window.removeEventListener("message", onMessage);
    }
    window.addEventListener("message", onMessage);
  });
}

/**
 * Sign out of THIS app's local session, clear the preview token, then redirect.
 *
 * Use this, never `authClient.signOut()` — see the note on `authClient`.
 * Sequencing lives in `scripts/sign-out-plan.mjs` so it can be unit-tested.
 *
 * **Rejects when deployed if the server never confirms.** There the session is
 * an HttpOnly cookie only the server can clear, so redirecting anyway would
 * report a sign-out that did not happen. `<UserButton />` handles that for you;
 * a hand-rolled control must catch it and let the visitor retry. In the live
 * preview the local clear is sufficient, so it always resolves.
 */
export async function signOut(
  redirectTo = "/",
  opts: { flush?: boolean } = {},
): Promise<void> {
  await runSignOut({
    livePreview: inLivePreview(),
    hasBearer: Boolean(getBearerToken()),
    // While the session is still live, so the saved project can reach the account.
    // Delete-account turns this off: the row is already gone, and a flush would write it back.
    flushWork:
      opts.flush === false
        ? undefined
        : async () => {
            const { flushWorkspaceSync } = await import("../workspace/sync-controller");
            await flushWorkspaceSync();
          },
    // Better Auth resolves with `{ error }` instead of rejecting, so surface a
    // failed response as a rejection for the sequence to act on.
    requestSignOut: async () => {
      const { error } = await authClient.signOut();
      if (error) throw new Error(error.message ?? "Sign-out failed");
    },
    clearToken: () => setBearerToken(null),
    // Only once the server has confirmed: a failed sign-out leaves the person signed in, with their data.
    clearLocalData: () => {
      LocalUserData.signedOut(LocalUserData.browser());
    },
    redirect: () => {
      window.location.href = redirectTo;
    },
  });
}
