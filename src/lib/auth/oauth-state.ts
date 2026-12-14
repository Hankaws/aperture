/**
 * How Google and X sign-in keeps its anti-forgery state, and what the page says
 * when that state is gone. Dependency-free so the server config, the sign-in page
 * and the tests share one copy.
 *
 * Better Auth's default keeps the state in the database but checks it against a
 * cookie that lives 5 minutes, so a person who left the Google or X screen open
 * for longer came back to a `state_mismatch` error. Keeping the state in one
 * encrypted cookie gives it the full 10 minutes Better Auth allows, and the
 * callback still refuses a state that is missing, altered, or not the one the
 * browser started with.
 */
export class OAuthState {
  /** Where the state lives: one encrypted cookie, valid for 10 minutes. */
  static readonly ACCOUNT = { storeStateStrategy: "cookie" } as const;

  /** Every failed sign-in lands here with `?error=<code>`, not on Better Auth's bare error page. */
  static readonly API_ERROR = { errorURL: "/login" } as const;

  private static readonly GONE = new Set(["state_mismatch", "state_invalid", "state_not_found"]);

  /** True when the sign-in's state is missing or no longer valid: left open too long, or started in another tab. */
  static isGone(code: string | undefined): boolean {
    return code !== undefined && OAuthState.GONE.has(code);
  }

  static readonly GONE_MESSAGE =
    "Sign-in took too long, or was started in another tab. Pick Google or X to try again.";
}
