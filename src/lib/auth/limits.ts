/**
 * What Better Auth's limiter counts in its own way. Dependency-free, so the server config and the
 * tests share one copy.
 *
 * It counts per address and path, and starts again only after `window` quiet seconds. One address
 * can be many people, such as an office, and those who come one after the other add up as well:
 *
 * - `/get-session` is not counted. A steady trickle of page loads reached the cap, and every page
 *   then loaded signed out until it paused. It is a read, and no password is guessed through it.
 * - A sign-in with Google or X, its start and its return, may come 100 times before one quiet
 *   second. Better Auth takes 3 starts before ten quiet seconds. That is meant for passwords, and
 *   here there is none to guess.
 *
 * Signing in with a password keeps Better Auth's own limit.
 */
const GOOGLE_OR_X = { window: 1, max: 100 };

export const AUTH_LIMITS = {
  customRules: {
    "/get-session": false as const,
    "/sign-in/oauth2": GOOGLE_OR_X,
    "/oauth2/callback/*": GOOGLE_OR_X,
  },
};
