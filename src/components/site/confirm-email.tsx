import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { addGoogle, authClient, inLivePreview } from "@/lib/auth/client";
import { addGoogleProblem, canConfirmEmail, googleProvider } from "@/lib/auth/confirm-email";
import { getDirectGoogleMode } from "@/lib/auth/sign-in-modes.api";

/**
 * For an account whose address was never confirmed, such as an older one with a password: add
 * Google from inside it. Anybody else sees nothing here. `added` and `problem` are how the person
 * came back from Google.
 */
export function ConfirmEmail({ added, problem }: { added: boolean; problem?: string }) {
  const { data: session } = authClient.useSession();
  const [provider, setProvider] = useState<string | null>(null);
  const [linked, setLinked] = useState<{ providerId: string }[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(problem ? addGoogleProblem(problem) : null);

  const user = session?.user;
  const unconfirmed = user?.emailVerified === false;
  useEffect(() => {
    // A new window cannot come back into the preview's frame with an added sign-in.
    if (!unconfirmed || inLivePreview()) return;
    let here = true;
    void Promise.all([getDirectGoogleMode(), authClient.listAccounts()])
      .then(([modes, accounts]) => {
        if (!here) return;
        setProvider(googleProvider(modes));
        setLinked(accounts.data ?? null);
      })
      // Without an answer there is no button. The next visit asks again.
      .catch(() => undefined);
    return () => {
      here = false;
    };
  }, [unconfirmed]);

  if (user && added)
    return (
      <p
        role="status"
        className="rounded-2xl border border-border bg-surface p-5 text-sm text-muted"
      >
        {unconfirmed
          ? "Google is added, and signs in to this account from now on. It did not confirm the address."
          : "Your email is confirmed. Google signs in to this account from now on, and your password still does."}
      </p>
    );
  if (!provider || !canConfirmEmail(user, linked)) return null;

  return (
    <section className="rounded-2xl border border-border bg-surface p-5">
      <h2 className="text-lg font-medium tracking-tight">Confirm your email</h2>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
        Nobody has confirmed yet that <span className="break-all text-fg">{user?.email}</span> is
        yours. Add the Google account with that address: it confirms the address, and signs in to
        this account from then on. Your password keeps working.
      </p>
      {error && (
        <p role="alert" className="mt-3 text-sm text-danger">
          {error}
        </p>
      )}
      <Button
        className="mt-4 pointer-coarse:h-11"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          addGoogle(provider).catch((reason: unknown) => {
            setBusy(false);
            setError(reason instanceof Error ? reason.message : addGoogleProblem(""));
          });
        }}
      >
        {busy ? "Opening Google…" : "Confirm with Google"}
      </Button>
    </section>
  );
}
