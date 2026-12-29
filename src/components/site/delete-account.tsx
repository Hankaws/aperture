import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { signOut } from "@/lib/auth/client";
import { deleteAccount } from "@/lib/account/delete";
import { clearGithubToken } from "@/lib/github/roundtrip";
import { haltWorkspaceSync } from "@/lib/workspace/sync-controller";
import { discardLocalProject } from "@/lib/workspace/store";

export function DeleteAccount() {
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  const confirmed = phrase.trim().toLowerCase() === "delete";

  return (
    <section className="mt-12 rounded-2xl border border-danger/40 p-5">
      <h2 className="text-lg font-medium tracking-tight">Delete account</h2>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-muted">
        This removes all saved projects, jobs, project memory, teams, policies, keys, tokens and the
        account. It also removes the project in this browser, so it is not saved again the next time
        you sign in. A hash of the deleted account ID remains to prevent old requests from restoring
        your data. Deletion cannot be undone. A key or token that you made elsewhere and pasted here
        keeps working there until you delete it.
      </p>
      <label className="mt-4 block text-sm text-muted" htmlFor="delete-account">
        Type <span className="text-fg">delete</span> to confirm
      </label>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Input
          id="delete-account"
          value={phrase}
          autoComplete="off"
          disabled={busy}
          onChange={(event) => setPhrase(event.target.value)}
          className="max-w-xs"
        />
        <Button
          variant="outline"
          disabled={busy || !confirmed}
          onClick={() => {
            setBusy(true);
            haltWorkspaceSync();
            void deleteAccount()
              .then(async (result) => {
                if (!result.ok) throw new Error(result.error);
                discardLocalProject();
                clearGithubToken();
                try {
                  await signOut("/", { flush: false });
                } catch {
                  window.location.href = "/";
                }
              })
              .catch((error: unknown) => {
                setBusy(false);
                toast.error(
                  error instanceof Error ? error.message : "Could not delete the account",
                );
              });
          }}
        >
          {busy ? "Deleting…" : "Delete account"}
        </Button>
      </div>
    </section>
  );
}
