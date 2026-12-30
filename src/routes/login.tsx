import { useState, type FormEvent } from "react";
import { createServerFn } from "@tanstack/react-start";
import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { pageHead } from "@/lib/page-head";
import { GROK_PROVIDERS, authClient, authEnabled, signIn } from "@/lib/auth/client";
import { OAuthState } from "@/lib/auth/oauth-state";
import { signInProblem } from "@/lib/auth/sign-in-problem";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InAppNote } from "@/components/site/in-app-note";
import { SiteNav } from "@/components/site/site-nav";
import { SitePage } from "@/components/site/site-page";
import { SiteShell } from "@/components/site/site-shell";
import { ApertureMark } from "@/components/ide/logo";
import { Skeleton } from "@/components/ui/skeleton";

const NEXT_ROUTES = [
  "/app",
  "/bot",
  "/chat",
  "/check",
  "/pricing",
  "/settings",
  "/team",
  "/admin",
] as const;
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
  const { directGoogleEnabled, brokerAuthEnabled } = await import("@/lib/auth/server");
  return { direct: directGoogleEnabled, broker: brokerAuthEnabled };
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

type LoginNext = (typeof NEXT_ROUTES)[number];

/** What signing in opens, said for the page the person was heading to. */
class LoginCopy {
  static preview(next: LoginNext): { eyebrow: string; title: string; body: string } {
    if (next === "/bot")
      return {
        eyebrow: "Aperture Bot",
        title: "Sign in to put the bot on your repositories.",
        body: "Connect GitHub and the bot reads each change. It opens a pull request only when nothing is red, and says what it could not check.",
      };
    if (next === "/app")
      return {
        eyebrow: "The editor",
        title: "Sign in to keep your projects and send to a model.",
        body: "Your projects are saved to your account, and the checks still run in your browser before you press Apply.",
      };
    return {
      eyebrow: "Your account",
      title: "One account for the editor, the bot and your keys.",
      body: "Your projects and settings follow you, and the checks stay deterministic: no model decides whether a change passes.",
    };
  }
}

const HIGHLIGHTS = [
  {
    title: "Deterministic PR checks",
    body: "No model in the check. The same change gets the same result, with the line that failed.",
  },
  {
    title: "Nothing written on GitHub unasked",
    body: "Checking a link only reads it. Aperture writes there when your bot opens a pull request, or when you turn on checks for a repository.",
  },
  {
    title: "Your key, your data",
    body: "Bring your own model key. It stays on this device, and the privacy page says what leaves the browser.",
  },
] as const;

/** The other half of the sign-in page: what signing in unlocks, and the check that needs no account. */
function LoginPreview({ next }: { next: LoginNext }) {
  const copy = LoginCopy.preview(next);
  return (
    <aside
      aria-labelledby="login-preview-heading"
      className="flex flex-col justify-center rounded-3xl bg-surface p-6 sm:p-8 lg:p-10"
    >
      <p className={SitePage.eyebrow}>{copy.eyebrow}</p>
      <h2
        id="login-preview-heading"
        className="mt-3 text-2xl font-medium tracking-tight text-balance sm:text-3xl"
      >
        {copy.title}
      </h2>
      <p className="mt-3 max-w-prose text-sm leading-relaxed text-pretty text-muted sm:text-base">
        {copy.body}
      </p>

      <figure className="mt-6 overflow-hidden rounded-2xl border border-border bg-bg">
        <figcaption className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-xs text-subtle">
          <span className="inline-flex items-center gap-2">
            <ApertureMark className="size-3.5" />
            Aperture Bot · verdict
          </span>
          <span className="font-mono">example</span>
        </figcaption>
        <ul className="divide-y divide-border text-sm">
          <li className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-muted">Types</span>
            <span className="text-ok">Passed</span>
          </li>
          <li className="flex items-center justify-between gap-3 px-4 py-2.5">
            <span className="text-muted">Tests</span>
            <span className="text-danger">1 failed</span>
          </li>
        </ul>
        <p className="flex items-center gap-2 border-t border-border bg-elevated px-4 py-2.5 text-sm font-medium text-fg">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-danger" />
          No PR when red
        </p>
      </figure>

      <ul className="mt-6 grid gap-4 sm:grid-cols-3 lg:grid-cols-1">
        {HIGHLIGHTS.map((item) => (
          <li key={item.title} className="flex gap-3">
            <span
              aria-hidden="true"
              className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-ok/15 text-xs text-ok"
            >
              ✓
            </span>
            <span>
              <span className="block text-sm font-medium text-fg">{item.title}</span>
              <span className="mt-0.5 block text-sm leading-relaxed text-muted">{item.body}</span>
            </span>
          </li>
        ))}
      </ul>

      <p className="mt-6 text-sm text-muted">
        Just want to check a pull request?{" "}
        <Link to="/check" className="text-fg underline underline-offset-2">
          Check it without an account
        </Link>
        .
      </p>
    </aside>
  );
}

function Login() {
  const { direct, broker } = Route.useLoaderData();
  const methods = direct && !broker ? "Google" : "Google or X";
  const brokerProviders = direct
    ? broker
      ? GROK_PROVIDERS.filter((provider) => provider.idp !== "google")
      : []
    : GROK_PROVIDERS;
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

  /** Google and X take the person away from this page. What stops them before that is said here. */
  async function attempt(start: () => Promise<{ error?: unknown } | void>): Promise<boolean> {
    setError(null);
    setBusy(true);
    try {
      const res = await start();
      if (res?.error) setError(signInProblem(res.error));
      return !res?.error;
    } catch (err) {
      setError(signInProblem(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await attempt(() => authClient.signIn.email({ email, password })))
      window.location.assign(landing(next, pr));
  }

  return (
    <SiteShell>
      <main className={SitePage.main}>
        <div className="grid items-stretch gap-4 lg:grid-cols-2 lg:gap-6">
          <div className="flex flex-col justify-center rounded-3xl border border-border bg-surface p-6 sm:p-8 lg:p-10">
            <div>
              <span className="mb-5 inline-flex size-11 items-center justify-center rounded-2xl border border-border bg-elevated">
                <ApertureMark className="size-6" />
              </span>
              <h1 className="text-3xl font-medium tracking-tight text-balance">
                Sign in to Aperture
              </h1>
              <p className="mt-2 text-sm text-muted sm:text-base">
                One account for the editor and your API keys.
              </p>
            </div>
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

            {authEnabled && <InAppNote />}
            {authEnabled ? (
              <div className="mt-6 flex flex-col gap-2">
                {direct && (
                  <Button
                    variant="outline"
                    className="h-11 w-full"
                    disabled={busy}
                    onClick={() =>
                      void attempt(() =>
                        authClient.signIn.social({
                          provider: "google",
                          callbackURL: landing(next, pr),
                          errorCallbackURL: "/login",
                        }),
                      )
                    }
                  >
                    Continue with Google
                  </Button>
                )}
                {brokerProviders.map((provider) => (
                  <Button
                    key={provider.providerId}
                    variant="outline"
                    className="h-11 w-full"
                    disabled={busy}
                    onClick={() =>
                      void attempt(() =>
                        signIn(provider.providerId, {
                          callbackURL: landing(next, pr),
                          errorCallbackURL: "/login",
                        }),
                      )
                    }
                  >
                    Continue with {provider.label}
                  </Button>
                ))}
              </div>
            ) : (
              <p className="mt-6 text-sm text-muted">Sign-in is disabled.</p>
            )}

            {!emailOpen && error && (
              <p role="alert" className="mt-3 text-center text-sm text-danger">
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
                className="mt-4 w-fit text-xs text-muted underline-offset-2 hover:text-fg hover:underline"
                onClick={() => setEmailOpen(true)}
              >
                Have an Aperture password? Sign in with email
              </button>
            )}

            <p className="mt-6 text-xs leading-relaxed text-subtle">
              Read{" "}
              <Link to="/privacy" className="text-muted underline underline-offset-2 hover:text-fg">
                what code leaves the browser
              </Link>
              , the{" "}
              <Link
                to="/security"
                className="text-muted underline underline-offset-2 hover:text-fg"
              >
                security page
              </Link>{" "}
              and the{" "}
              <Link to="/terms" className="text-muted underline underline-offset-2 hover:text-fg">
                terms
              </Link>
              . After sign-in the project is saved and each send goes through Aperture's server.
            </p>
            <p className="mt-2 text-xs text-subtle">
              New accounts start on Hobby, which is free.{" "}
              <Link to="/pricing" className="text-muted underline underline-offset-2 hover:text-fg">
                See the plans
              </Link>
              .
            </p>
          </div>
          <LoginPreview next={next} />
        </div>
      </main>
    </SiteShell>
  );
}
