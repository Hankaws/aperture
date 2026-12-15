/**
 * Google and X sign-in in its own window, watched from the tab that started it. Dependency-free so the browser, the server route and the tests share
 * one copy.
 *
 * Sign-in goes app -> Grok auth broker (auth.grok.me) -> Google or X. The broker
 * keeps its own anti-forgery state for the Google/X leg in a
 * __Secure-better-auth.state cookie with Max-Age=300. Approving after 5 minutes
 * makes the broker refuse the return with state_mismatch on its own error page,
 * and that page has no way back to this app. Nothing in this app can extend the
 * broker's cookie, and its check must not be weakened.
 *
 * So the deployed site opens sign-in in a window it can watch, and the tab that
 * started it counts the broker's 5 minutes. The window itself is never reloaded
 * or closed by this code while sign-in is under way: a person may be typing a
 * password in it, and a reload would wipe it. Instead, 30 seconds before the
 * broker's state runs out the starting tab shows a notice with a Restart
 * sign-in button, and at 5 minutes it says the sign-in expired. Only that
 * button (a person's click) sends the window to a fresh start, with new state
 * on both legs.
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
  | { kind: "cancelled" };

/** How old the current start is, against the broker's 5-minute state. */
export type SignInWindowPhase = "fresh" | "expiring" | "expired";

/** A running watch: its result, and the person's own Restart and a new sign-in's cancel. */
export type SignInWindowWatch = {
  readonly result: Promise<SignInWindowResult>;
  /** Call only from a person's click. Sends `next` (or the same window) to a fresh start. */
  restart(next?: WatchedWindow): void;
  /** Stop watching without touching the window (another sign-in replaced this one). */
  cancel(): void;
};

export type SignInWindowClock = {
  now(): number;
  every(fn: () => void, ms: number): () => void;
  /** Subscribe to window messages; returns unsubscribe. */
  onMessage(fn: (origin: string, data: unknown) => void): () => void;
};

export class SignInWindow {
  /** The broker's __Secure-better-auth.state Max-Age, measured on auth.grok.me. */
  static readonly BROKER_STATE_TTL_MS = 5 * 60_000;

  /** Offer Restart this long after a start: 30 s before the broker's state expires. */
  static readonly NOTICE_AFTER_MS = SignInWindow.BROKER_STATE_TTL_MS - 30_000;

  /** What the starting tab says in each phase; null while the start is fresh. */
  static readonly NOTICES: Readonly<Record<SignInWindowPhase, string | null>> = {
    fresh: null,
    expiring:
      "This sign-in expires in 30 seconds. If you're still on the Google or X screen, finish now, or restart sign-in to get a fresh 5 minutes.",
    expired:
      "This sign-in expired after 5 minutes, so Google or X can't finish it. Restart sign-in to try again.",
  };

  /** The deployed server route that starts and finishes sign-in in the window. */
  static readonly PATH = "/api/sign-in-window";

  static readonly TICK_MS = 500;

  /** How long to keep listening once the window reads as closed (closed, or cut off by COOP). */
  static readonly DETACHED_WAIT_MS = 20 * 60_000;

  /** Same-origin channel the finish page reports on when it has no opener. */
  static readonly CHANNEL = "grok-auth-sign-in";

  /** What the opener answers on CHANNEL, so the finish page knows to close. */
  static readonly ACK = { source: "grok-auth-ack" } as const;

  /** The phase of a start that began `elapsedMs` ago. Never acts on the window. */
  static phase(elapsedMs: number): SignInWindowPhase {
    if (elapsedMs >= SignInWindow.BROKER_STATE_TTL_MS) return "expired";
    if (elapsedMs >= SignInWindow.NOTICE_AFTER_MS) return "expiring";
    return "fresh";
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

  /** Where the opener goes after a failed sign-in. */
  static errorDestination(errorCallbackURL: string, error: string): string {
    const url = new URL(errorCallbackURL, "https://app.invalid");
    url.searchParams.set("error", error);
    return url.pathname + url.search;
  }

  /**
   * Watch a sign-in window that is already on its first start URL. Reports the
   * phase of the current start as it changes, and settles on the finish
   * message, the window staying closed, or cancel. It never reloads or closes
   * the window while sign-in is under way: only `restart` (a person's click)
   * sends it to a fresh start.
   */
  static watch(
    popup: WatchedWindow,
    opts: {
      origin: string;
      startUrl: (attempt: number) => string;
      clock: SignInWindowClock;
      /** The window's URL when it is on this origin, else null (cross-origin reads throw). */
      peek?: () => string | null;
      /** Called with the starting phase, then whenever it changes. */
      onPhase?: (phase: SignInWindowPhase) => void;
    },
  ): SignInWindowWatch {
    const { clock } = opts;
    let target = popup;
    let settled = false;
    let starts = 1;
    let startedAt = clock.now();
    let closedAt: number | null = null;
    let phase: SignInWindowPhase = "fresh";
    let settle: (result: SignInWindowResult) => void = () => {};
    const result = new Promise<SignInWindowResult>((resolve) => {
      settle = (r) => {
        if (settled) return;
        settled = true;
        stopTick();
        stopMessages();
        resolve(r);
      };
    });
    const report = (now: number) => {
      const current = SignInWindow.phase(now - startedAt);
      if (current === phase) return;
      phase = current;
      opts.onPhase?.(phase);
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
      // The broker's clock runs whether or not the window can still be seen (X's
      // opener policy makes it read as closed while the person logs in).
      report(now);
      if (closedAt !== null || target.closed) {
        closedAt ??= now;
        if (now - closedAt >= SignInWindow.DETACHED_WAIT_MS) settle({ kind: "closed" });
        return;
      }
      // A failure before the state could be read sends the window to this app's
      // sign-in page: sign-in is over, nothing is being typed there. Take its code
      // and finish in the starting tab instead of leaving a second sign-in page.
      const landed = SignInWindow.landedError(opts.peek?.() ?? null, opts.origin);
      if (landed !== null) {
        try {
          target.close();
        } catch {
          /* already gone */
        }
        settle({ kind: "failed", error: landed });
      }
    }, SignInWindow.TICK_MS);
    opts.onPhase?.(phase);
    return {
      result,
      restart(next?: WatchedWindow) {
        if (settled) return;
        if (next) target = next;
        starts += 1;
        startedAt = clock.now();
        closedAt = null;
        target.location.replace(opts.startUrl(starts));
        report(startedAt);
      },
      cancel() {
        settle({ kind: "cancelled" });
      },
    };
  }
}
