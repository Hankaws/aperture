import { useMemo } from "react";
import { useHydrated } from "@tanstack/react-router";
import { authClient, authEnabled } from "./client";

/** Normalized user shape used across the app, auth on or off. */
export type AppUser = {
  id: string;
  displayName: string | null;
  primaryEmail: string | null;
  profileImageUrl: string | null;
  /** True when this is the sandbox/dev fallback (auth not configured). */
  isDevFallback: boolean;
};

/**
 * Stable fallback user, used ONLY when auth is disabled
 * (`VITE_AUTH_ENABLED=false`, the shipped default). With auth on, the sandbox
 * live preview does real sign-in via the baked preview client. Its id is a
 * client-side placeholder only: the server gives each browser its own
 * anonymous id (`./visitor`) and never trusts one sent by the client.
 */
export const DEV_USER: AppUser = {
  id: "dev-user",
  displayName: "Dev User",
  primaryEmail: "dev@example.com",
  profileImageUrl: null,
  isDevFallback: true,
};

/** `useCurrentUserState()` result: the user plus the session-loading flag. */
export type CurrentUserState = {
  /** The user — `null` BOTH while the session loads and when signed out. */
  user: AppUser | null;
  /** True while the session is still resolving — don't treat `user: null` as signed out yet. */
  isPending: boolean;
};

/**
 * Current user + loading state. Same behavior in live preview and when deployed:
 *   - Auth enabled -> the real signed-in user; `user` is `null` while
 *                            the session resolves (`isPending: true`) and when
 *                            signed out (`isPending: false`). Session comes from
 *                            Better Auth `useSession()` → `/api/auth/get-session`
 *                            (cookie when deployed; bearer in live preview).
 *   - Auth disabled (`VITE_AUTH_ENABLED=false`) -> `DEV_USER`, never pending.
 *
 * Protect a route by waiting out `isPending` before acting on `user` —
 * redirecting on `user: null` alone bounces signed-in visitors to sign-in on
 * every hard reload:
 *
 *   import { RedirectToSignIn } from "@/lib/auth/gates";
 *   const { user, isPending } = useCurrentUserState();
 *   if (isPending) return null;              // still resolving — don't redirect yet
 *   if (!user) return <RedirectToSignIn />;  // definitely signed out
 *
 * Until the page has hydrated it reports pending, whatever the session store
 * says. The server always renders a pending session, and the browser's store
 * can settle first (a lazy route's code still loading), so branching on the
 * raw state drew different markup on each side: a React hydration mismatch
 * (#418) that threw away the server's HTML. A component mounted after
 * hydration sees the real state on its first render.
 */
export const useCurrentUserState: () => CurrentUserState = authEnabled
  ? useSessionUser
  : useDevUser;

function useDevUser(): CurrentUserState {
  return { user: DEV_USER, isPending: false };
}

const PENDING: CurrentUserState = { user: null, isPending: true };

function useSessionUser(): CurrentUserState {
  const hydrated = useHydrated();
  const { data, isPending } = authClient.useSession();
  const raw = data?.user;
  // The fields, not the object: the session hands back a new object on every read.
  const signedIn = Boolean(raw);
  const id = raw?.id;
  const name = raw?.name;
  const email = raw?.email;
  const image = raw?.image;
  const user = useMemo<AppUser | null>(() => {
    if (!signedIn || id === undefined) return null;
    return {
      id,
      displayName: name ?? null,
      primaryEmail: email ?? null,
      profileImageUrl: image ?? null,
      isDevFallback: false,
    };
  }, [signedIn, id, name, email, image]);
  return hydrated ? { user, isPending } : PENDING;
}

/**
 * Convenience view of `useCurrentUserState().user` for display (e.g.
 * `user?.displayName ?? "Guest"`). NOTE: `null` means *loading OR signed out* —
 * for redirects/guards use `useCurrentUserState()` and check `isPending`.
 */
export function useCurrentUser(): AppUser | null {
  return useCurrentUserState().user;
}
