import { useState, type FormEvent } from "react";
import { createServerFn } from "@tanstack/react-start";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { GROK_PROVIDERS, authClient, authEnabled, signIn } from "@/lib/auth/client";
import { OAuthState } from "@/lib/auth/oauth-state";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { ApertureMark } from "@/components/ide/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SiteNav } from "@/components/site/site-nav";
import { Skeleton } from "@/components/ui/skeleton";

const NEXT_ROUTES = ["/app", "/bot", "/chat", "/check", "/pricing", "/settings"] as const;
type NextRoute = (typeof NEXT_ROUTES)[number];

function parseNext(value: unknown): NextRoute {
  return NEXT_ROUTES.includes(value as NextRoute) ? (value as NextRoute) : "/app";
}

/** Where to land once signed in: the page, and on /check the pull request it was checking. */
function landing(next: NextRoute, pr: string | undefined): string {
  return next === "/check" && pr ? `/check?pr=${encodeURIComponent(pr)}` : next;
}

/**
 * What to say when Google or X sign-in comes back with an error. Better Auth
 * redirects here with `?error=<code>`; only the code is read, never shown.
 */
/** Where to report an account someone made with your email: a private GitHub security report. */
const REPORT_URL = "https://github.com/Hankaws/aperture/security/advisories/new";

function providerErrorMessage(code: string): string {
  if (code === "account_not_linked")
    return "An account with this email was already made with a password, and its email was never confirmed, so Aperture won't join this sign-in to it. Sign in with that email and password below.";
  if (OAuthState.isGone(code)) return OAuthState.GONE_MESSAGE;
  return "That sign-in didn't complete. Try again.";
}

const getDirectGoogleMode = createServerFn({ method: "GET" }).handler(async () => {
  const { directGoogleEnabled } = await import("@/lib/auth/server");
  return directGoogleEnabled;
});

export const Route = createFileRoute("/login")({
  loader: () => getDirectGoogleMode(),
  validateSearch: (
    s: Record<string, unknown>,
  ): { next: NextRoute; pr?: string; error?: string } => ({
    next: parseNext(s.next),
    // /check comes back to the pull request it was checking (`signInPath` in lib/github/oauth.ts).
    ...(parseNext(s.next) === "/check" && typeof s.pr === "string" && s.pr.trim()
      ? { pr: s.pr.trim().slice(0, 300) }
      : {}),
    ...(typeof s.error === "string" && s.error ? { error: s.error } : {}),
  }),
  head: () => pageHead("login"),
  component: Login,
});

function Login() {
  const direct = Route.useLoaderData();
  const methods = direct ? "Google" : "Google or X";
  const { next, pr, error: providerError } = Route.useSearch();
  const { user, isPending } = useCurrentUserState();
  // New accounts come from Google or X; the email form is for accounts that already have a password.
  const [emailOpen, setEmailOpen] = useState(providerError === "account_not_linked");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (isPending) {
    return (
      <div className="min-h-dvh bg-bg">
        <SiteNav />
        <Skeleton className="mx-auto mt-24 h-40 max-w-sm rounded-2xl" />
      </div>
    );
  }
  if (user) {
    if (next === "/settings") return <Navigate to="/settings" search={{ tab: "models" }} />;
    if (next === "/check" && pr) return <Navigate to="/check" search={{ pr }} />;
    return <Navigate to={next} />;
  }

  async function onEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await authClient.signIn.email({ email, password });
      if (res.error) throw new Error(res.error.message);
      window.location.assign(landing(next, pr));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-dvh bg-bg text-fg">
      <SiteNav />
      <main className="mx-auto grid max-w-md place-items-center px-4 py-16">
        <div className="w-full rounded-2xl border border-border bg-surface p-6">
          <ApertureMark className="size-7" />
          <h1 className="mt-4 text-xl font-medium tracking-tight">Sign in to Aperture</h1>
          <p className="mt-1 text-sm text-muted">
            One account for the editor and your API keys. New here? Continue with {methods} to
            create it.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted">
            Before you open a repo or add a key, read{" "}
            <Link to="/privacy" className="text-fg underline-offset-2 underline">
              what code leaves the browser
            </Link>{" "}
            (after sign-in the project is saved and each send goes through Aperture&apos;s server)
            and the{" "}
            <Link to="/security" className="text-fg underline-offset-2 underline">
              security page
            </Link>{" "}
            and the{" "}
            <Link to="/terms" className="text-fg underline-offset-2 underline">
              terms
            </Link>
            .
          </p>

          {providerError && (
            <p
              role="alert"
              className="mt-4 rounded-lg border border-border bg-elevated p-3 text-sm leading-relaxed text-fg"
            >
              {providerErrorMessage(providerError)}
              {providerError === "account_not_linked" && (
                <>
                  {" "}
                  Didn&apos;t make that account? Someone else may have used your email.{" "}
                  <a
                    href={REPORT_URL}
                    className="underline-offset-2 hover:text-accent"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Report it privately
                  </a>{" "}
                  and it will be removed, so you can sign in with {methods}.
                </>
              )}
            </p>
          )}

          {authEnabled ? (
            <div className="mt-6 flex flex-col gap-2">
              {direct ? (
                <Button
                  variant="outline"
                  className="h-11 w-full"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError(null);
                    try {
                      const res = await authClient.signIn.social({
                        provider: "google",
                        callbackURL: landing(next, pr),
                        errorCallbackURL: "/login",
                      });
                      if (res.error) setError("Google sign-in failed. Please try again.");
                    } catch {
                      setError("Google sign-in failed. Please try again.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Continue with Google
                </Button>
              ) : (
                GROK_PROVIDERS.map((provider) => (
                  <Button
                    key={provider.providerId}
                    variant="outline"
                    className="h-11 w-full"
                    onClick={() =>
                      void signIn(provider.providerId, {
                        callbackURL: landing(next, pr),
                        errorCallbackURL: "/login",
                      })
                    }
                  >
                    Continue with {provider.label}
                  </Button>
                ))
              )}
            </div>
          ) : (
            <p className="mt-6 text-sm text-muted">Sign-in is disabled.</p>
          )}

          {!emailOpen && error && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
          {emailOpen ? (
            <form
              className="mt-6 space-y-3 border-t border-border pt-6"
              onSubmit={(event) => void onEmail(event)}
            >
              <p className="text-xs text-muted">
                For accounts that already have a password. New accounts are made with {methods}.
              </p>
              <div>
                <label htmlFor="login-email" className="mb-1 block text-xs text-muted">
                  Email
                </label>
                <Input
                  id="login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="you@studio.dev"
                  autoComplete="email"
                />
              </div>
              <div>
                <label htmlFor="login-password" className="mb-1 block text-xs text-muted">
                  Password
                </label>
                <Input
                  id="login-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  placeholder="Password"
                  autoComplete="current-password"
                />
              </div>
              {error && (
                <p role="alert" className="text-sm text-danger">
                  {error}
                </p>
              )}
              <Button type="submit" variant="outline" className="h-10 w-full" disabled={busy}>
                {busy ? "Working…" : "Sign in with email"}
              </Button>
            </form>
          ) : (
            <button
              type="button"
              className="mt-4 w-full text-center text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
              onClick={() => setEmailOpen(true)}
            >
              Have an Aperture password? Sign in with email
            </button>
          )}

          <p className="mt-4 text-center text-xs text-subtle">
            New accounts start on Hobby, which is free.{" "}
            <Link to="/pricing" className="text-muted underline underline-offset-2 hover:text-fg">
              See the plans
            </Link>
            .
          </p>
        </div>
      </main>
    </div>
  );
}
