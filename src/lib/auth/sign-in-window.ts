/**
 * Google and X sign-in in its own window, restarted before the broker's state
 * runs out. Dependency-free so the browser, the server route and the tests share
 * one copy.
 *
 * Sign-in goes app -> Grok auth broker (auth.grok.me) -> Google or X. The broker
 * keeps its own anti-forgery state for the Google/X leg in a
 * __Secure-better-auth.state cookie with Max-Age=300. Approving after 5 minutes
 * makes the broker refuse the return with state_mismatch on its own error page,
 * and that page has no way back to this app. Nothing in this app can extend the
 * broker's cookie, and its check must not be weakened.
 *
 * So the deployed site opens sign-in in a window it can watch. Before the
 * broker's 5 minutes are up the window is sent to a fresh sign-in, with new
 * state on both legs, so the person approves on a screen that can still finish.
 * After MAX_STARTS starts the window is closed and the sign-in page says it took
 * too long.
 *
 * X's login page (x.com/i/flow/login) sends Cross-Origin-Opener-Policy:
 * same-origin-allow-popups, which cuts the window off from this page: it then
 * reads as closed and can no longer be restarted. The finish page therefore also
 * reports on a same-origin BroadcastChannel, and the watcher keeps listening for
 * DETACHED_WAIT_MS after the window "closes", so a person who had to log in to X
 * still comes back signed in here. No state check is skipped: every start makes new state, and both
 * callbacks still refuse any state that is missing, altered or expired.
 */

/** A popup the opener can watch, narrowed to what the watcher uses (and tests fake). */
export type WatchedWindow = {
  readonly closed: boolean;
  location: { replace(url: string): void };
  close(): void;
};

/** What the sign-in window says when it finishes on this app's origin. */
export type SignInWindowMessage = {
  source: "grok-auth-popup";
  /** True when the callback set a session. */
  ok: boolean;
  /** The live-preview bearer token; always null on the deployed site (the session is an HttpOnly cookie). */
  token: string | null;
  error?: string;
};

export type SignInWindowResult =
  | { kind: "signed-in" }
  | { kind: "failed"; error: string }
  | { kind: "closed" }
  | { kind: "timed-out" };

export type SignInWindowClock = {
  now(): number;
  every(fn: () => void, ms: number): () => void;
  /** Subscribe to window messages; returns unsubscribe. */
  onMessage(fn: (origin: string, data: unknown) => void): () => void;
};

export class SignInWindow {
  /** The broker's __Secure-better-auth.state Max-Age, measured on auth.grok.me. */
  static readonly BROKER_STATE_TTL_MS = 5 * 60_000;

  /** Restart this long after a start: 30 s before the broker's state expires. */
  static readonly RESTART_AFTER_MS = SignInWindow.BROKER_STATE_TTL_MS - 30_000;

  /** Starts before giving up (about 18 minutes in all). */
  static readonly MAX_STARTS = 4;

  /** The deployed server route that starts and finishes sign-in in the window. */
  static readonly PATH = "/api/sign-in-window";

  static readonly TICK_MS = 500;

  /** How long to keep listening once the window reads as closed (closed, or cut off by COOP). */
  static readonly DETACHED_WAIT_MS = 20 * 60_000;

  /** Same-origin channel the finish page reports on when it has no opener. */
  static readonly CHANNEL = "grok-auth-sign-in";

  /** What the opener answers on CHANNEL, so the finish page knows to close. */
  static readonly ACK = { source: "grok-auth-ack" } as const;

  /** Error code the sign-in page already explains as "took too long". */
  static readonly TIMED_OUT_ERROR = "state_mismatch";

  /** What to do now, given when the current start began and how many starts there have been. */
  static next(elapsedMs: number, starts: number): "wait" | "restart" | "give-up" {
    if (elapsedMs < SignInWindow.RESTART_AFTER_MS) return "wait";
    return starts >= SignInWindow.MAX_STARTS ? "give-up" : "restart";
  }

  /** Same-origin path only; anything else becomes "/". */
  static safeNext(value: string | null | undefined): string {
    if (!value || !value.startsWith("/") || value.startsWith("//") || value.includes("\\"))
      return "/";
    return value;
  }

  /** Where the window goes to (re)start sign-in with one provider. */
  static startUrl(origin: string, providerId: string, next: string, attempt: number): string {
    const url = new URL(SignInWindow.PATH, origin);
    url.searchParams.set("providerId", providerId);
    url.searchParams.set("next", SignInWindow.safeNext(next));
    url.searchParams.set("attempt", String(attempt));
    return url.href;
  }

  /** The message for the finish page: never carries a token unless asked to (live preview). */
  static finishMessage(
    error: string | null,
    sessionToken: string | null,
    includeToken: boolean,
  ): SignInWindowMessage {
    if (error !== null)
      return {
        source: "grok-auth-popup",
        ok: false,
        token: null,
        error: error || "sign_in_failed",
      };
    return {
      source: "grok-auth-popup",
      ok: sessionToken !== null,
      token: includeToken ? sessionToken : null,
    };
  }

  static parseMessage(data: unknown): SignInWindowMessage | null {
    if (!data || typeof data !== "object") return null;
    const m = data as Partial<SignInWindowMessage>;
    if (m.source !== "grok-auth-popup") return null;
    const token = typeof m.token === "string" ? m.token : null;
    // Older finish pages sent no ok flag: a token meant success.
    const ok = typeof m.ok === "boolean" ? m.ok : token !== null;
    return {
      source: "grok-auth-popup",
      ok,
      token,
      ...(typeof m.error === "string" ? { error: m.error } : {}),
    };
  }

  /** The error code when the window ended up on this app's /login?error=..., else null. */
  static landedError(windowUrl: string | null, origin: string): string | null {
    if (!windowUrl) return null;
    try {
      const url = new URL(windowUrl);
      if (url.origin !== origin || url.pathname !== "/login") return null;
      return url.searchParams.get("error") || null;
    } catch {
      return null;
    }
  }

  /** Where the opener goes after a failed or timed-out sign-in. */
  static errorDestination(errorCallbackURL: string, error: string): string {
    const url = new URL(errorCallbackURL, "https://app.invalid");
    url.searchParams.set("error", error);
    return url.pathname + url.search;
  }

  /**
   * Watch a sign-in window that is already on its first start URL. Restarts it
   * before the broker's state expires, and settles on the finish message, the
   * window closing, or the last start running out.
   */
  static watch(
    popup: WatchedWindow,
    opts: {
      origin: string;
      startUrl: (attempt: number) => string;
      clock: SignInWindowClock;
      /** The window's URL when it is on this origin, else null (cross-origin reads throw). */
      peek?: () => string | null;
    },
  ): Promise<SignInWindowResult> {
    const { clock } = opts;
    return new Promise((resolve) => {
      let settled = false;
      let starts = 1;
      let startedAt = clock.now();
      let closedAt: number | null = null;
      const settle = (result: SignInWindowResult) => {
        if (settled) return;
        settled = true;
        stopTick();
        stopMessages();
        resolve(result);
      };
      const stopMessages = clock.onMessage((origin, data) => {
        if (origin !== opts.origin) return;
        const message = SignInWindow.parseMessage(data);
        if (!message) return;
        if (message.ok) settle({ kind: "signed-in" });
        else settle({ kind: "failed", error: message.error ?? "sign_in_failed" });
      });
      const stopTick = clock.every(() => {
        const now = clock.now();
        if (closedAt !== null || popup.closed) {
          closedAt ??= now;
          if (now - closedAt >= SignInWindow.DETACHED_WAIT_MS) settle({ kind: "closed" });
          return;
        }
        // A failure before the state could be read sends the window to the sign-in
        // page itself; take its code and finish here instead of leaving it there.
        const landed = SignInWindow.landedError(opts.peek?.() ?? null, opts.origin);
        if (landed !== null) {
          try {
            popup.close();
          } catch {
            /* already gone */
          }
          settle({ kind: "failed", error: landed });
          return;
        }
        const step = SignInWindow.next(now - startedAt, starts);
        if (step === "wait") return;
        if (step === "give-up") {
          try {
            popup.close();
          } catch {
            /* already gone */
          }
          settle({ kind: "timed-out" });
          return;
        }
        starts += 1;
        startedAt = now;
        popup.location.replace(opts.startUrl(starts));
      }, SignInWindow.TICK_MS);
    });
  }
}
