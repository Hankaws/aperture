import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { Navigate } from "@tanstack/react-router";
import { GROK_PROVIDERS, authEnabled, signIn, signOut } from "./client";
import { cn } from "@/lib/utils";
import { hasGateSessionMarker } from "./gate-session-marker";
import { resolveSignInGateState } from "./sign-in-gate";
import { useCurrentUser, useCurrentUserState } from "./use-current-user";

const subscribeToNothing = () => () => {};
const noGateSessionOnServer = () => false;

/**
 * Auth state components — plain wrappers around `useCurrentUserState()`.
 *
 * With auth on, visitors are signed out until they authenticate — in the sandbox
 * live preview too, which does real sign-in. The shared dev user appears only
 * when auth is disabled (`VITE_AUTH_ENABLED=false`, the shipped default).
 * While the session is still resolving, gates that care about signed-out state
 * render nothing so there's no signed-out flash on hard reload.
 */

/** Where `RedirectToSignIn` sends signed-out visitors. Create this route. */
export const SIGN_IN_PATH = "/login";

/** Render children only when a user is present (real session, or the disabled-auth dev user). */
export function SignedIn({ children }: { children: ReactNode }) {
  const { user } = useCurrentUserState();
  return user ? <>{children}</> : null;
}

/**
 * Render children only once we KNOW the visitor is signed out (`isPending` has
 * cleared and there is no user). Hidden while the session is still loading.
 */
export function SignedOut({ children }: { children: ReactNode }) {
  const { user, isPending } = useCurrentUserState();
  if (isPending || user) return null;
  return <>{children}</>;
}

/**
 * Client-side redirect to the sign-in route (TanStack `<Navigate>` — NOT a full
 * `window.location` reload). A hard navigation re-bootstraps the SPA and re-runs
 * session loading, which feels like a second "Loading…" on /login.
 *
 * Guard routes by waiting out `isPending` first (see `use-current-user`), then
 * render this.
 */
export function RedirectToSignIn({ to = SIGN_IN_PATH }: { to?: string }) {
  return <Navigate to={to} />;
}

export function SignInGate({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback?: ReactNode;
}) {
  const { user, isPending } = useCurrentUserState();
  const state = resolveSignInGateState({ isPending, hasUser: user !== null });
  if (state === "pending") return null;
  if (state === "signed_in") return <>{children}</>;
  return <>{fallback ?? <SignInButtons />}</>;
}

export function SignInButtons() {
  return (
    <div className="flex w-full max-w-sm flex-col gap-2">
      {GROK_PROVIDERS.map((p) => (
        <button
          key={p.providerId}
          type="button"
          onClick={() => signIn(p.providerId, { callbackURL: "/" })}
          className="w-full cursor-pointer rounded-md border border-neutral-300 px-4 py-2 hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-900"
        >
          Continue with {p.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The box a `position: fixed` element inside `el` is placed in: the window, unless an ancestor
 * has a transform, filter or containment (the phone menu slides in with one), which then is.
 */
function fixedFrame(el: HTMLElement): { left: number; right: number; bottom: number } {
  for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) {
    const style = getComputedStyle(n);
    if (
      style.transform !== "none" ||
      style.filter !== "none" ||
      /paint|layout|strict|content/.test(style.contain)
    ) {
      const box = n.getBoundingClientRect();
      return { left: box.left, right: box.right, bottom: box.bottom };
    }
  }
  return { left: 0, right: window.innerWidth, bottom: window.innerHeight };
}

/**
 * Minimal signed-in identity chip + sign-out. Restyle freely (see the
 * `design-ui` skill). Sign-out is only shown when auth is enabled (the
 * disabled-auth dev user has nothing to sign out of) and the session is not
 * gate-materialized — behind the gate the next request signs the viewer
 * straight back in, so a sign-out control there is a broken loop.
 */
export function UserButton({
  compact = false,
  menu = "below",
}: {
  compact?: boolean;
  /**
   * Where the compact menu opens. `below`, hanging off the avatar's right edge, suits a top bar.
   * `above` opens up from the avatar's left edge and `above-end` from its right edge, for the
   * sidebar's foot. Those two are placed from where the avatar is, outside the flow (`fixed`):
   * the sidebar scrolls on a short screen, and a menu inside a scrolling box is cut off at its
   * edge.
   */
  menu?: "below" | "above" | "above-end";
}) {
  const user = useCurrentUser();
  const [signingOut, setSigningOut] = useState(false);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties>({});
  const button = useRef<HTMLButtonElement>(null);
  const holder = useRef<HTMLDivElement>(null);

  // Open, it closes on Escape (focus back on the avatar) and on a click anywhere else.
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (event: PointerEvent) => {
      if (!holder.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);
  const gateSession = useSyncExternalStore(
    subscribeToNothing,
    hasGateSessionMarker,
    noGateSessionOnServer,
  );
  if (!user) return null;
  const label = user.displayName ?? user.primaryEmail ?? "Account";
  const avatar = user.profileImageUrl ? (
    <img src={user.profileImageUrl} alt="" className="size-7 rounded-full object-cover" />
  ) : (
    <span className="grid size-7 place-items-center rounded-full bg-elevated text-xs font-medium text-fg">
      {label.charAt(0).toUpperCase()}
    </span>
  );

  if (compact) {
    return (
      <div ref={holder} className="relative">
        <button
          ref={button}
          type="button"
          data-user-button
          aria-label={label}
          aria-expanded={open}
          className="rounded-full"
          onClick={() => {
            const box = button.current?.getBoundingClientRect();
            if (box && button.current && menu !== "below") {
              const frame = fixedFrame(button.current);
              setPlace({
                position: "fixed",
                bottom: frame.bottom - box.top + 8,
                ...(menu === "above-end"
                  ? { right: Math.max(8, frame.right - box.right) }
                  : { left: Math.max(8, box.left - frame.left) }),
              });
            }
            setOpen((v) => !v);
          }}
        >
          {avatar}
        </button>
        {open && (
          <div
            data-user-menu
            style={menu === "below" ? undefined : place}
            className={cn(
              "z-40 w-52 overflow-hidden rounded-lg border border-border bg-elevated py-1 shadow-[var(--shadow-float)]",
              menu === "below" && "absolute right-0 top-9",
            )}
          >
            <p className="truncate px-3 py-2 text-sm text-fg">{label}</p>
            {authEnabled && !gateSession && (
              <button
                type="button"
                disabled={signingOut}
                className="flex h-11 w-full items-center px-3 text-left text-sm text-fg hover:bg-bg disabled:opacity-50"
                onClick={() => {
                  setSigningOut(true);
                  void signOut().catch(() => setSigningOut(false));
                }}
              >
                {signingOut ? "Signing out…" : "Sign out"}
              </button>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex items-center gap-2">
      {avatar}
      <span className="hidden max-w-28 truncate text-sm font-medium lg:inline-block">{label}</span>
      {authEnabled && !gateSession && (
        <button
          type="button"
          disabled={signingOut}
          onClick={() => {
            setSigningOut(true);
            void signOut().catch(() => setSigningOut(false));
          }}
          className="hidden cursor-pointer text-sm underline-offset-4 opacity-70 hover:underline disabled:cursor-wait disabled:no-underline md:inline"
        >
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      )}
    </div>
  );
}
