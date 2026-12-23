import { useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { SECOND_SOURCES, secondModelLabel, type SecondSource } from "@/lib/agent/second-model";
import { getAccount, type AccountSnapshot } from "@/lib/billing/api";
import { getProjectSecondModel, setProjectSecondModel } from "@/lib/projects/api";

function usable(account: AccountSnapshot, source: SecondSource): boolean {
  if (source === "custom") return Boolean(account.custom.base && account.custom.model);
  return account.keys[source].set;
}

/** Which model goes on with a run of this project that the picked one cannot finish. None by default. */
export function ProjectSecondModel({ projectId }: { projectId: string }) {
  const id = useId();
  const [loaded, setLoaded] = useState<{
    account: AccountSnapshot;
    saved: SecondSource | null;
  } | null>(null);
  const [choice, setChoice] = useState<SecondSource | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setFailed(false);
    void Promise.all([getAccount(), getProjectSecondModel({ data: { projectId } })])
      .then(([account, { source }]) => {
        if (!live) return;
        setLoaded({ account, saved: source });
        setChoice(source);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [projectId, attempt]);

  async function save() {
    setBusy(true);
    try {
      await setProjectSecondModel({ data: { projectId, source: choice } });
      setLoaded((now) => now && { ...now, saved: choice });
      toast.success(choice ? "Second model saved" : "Second model removed");
    } catch {
      toast.error("Could not save the second model");
    } finally {
      setBusy(false);
    }
  }

  if (failed)
    return <Button onClick={() => setAttempt((n) => n + 1)}>Retry loading second model</Button>;
  if (!loaded) return <p className="text-sm text-muted">Loading second model…</p>;
  const { account, saved } = loaded;
  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-3 border-t border-border pt-4">
      <h3 id={`${id}-heading`} className="text-sm font-medium">
        Second model
      </h3>
      <p id={`${id}-about`} className="max-w-xl text-sm text-muted">
        It goes on with a run when the model you picked is busy, down or out of credit. This
        project's code then goes to that provider too, and the reply says so. Both count toward your
        limits. A model on this computer is never replaced.
      </p>
      <div className="max-w-sm space-y-1.5 text-sm">
        <label htmlFor={`${id}-source`}>When the picked model cannot answer</label>
        <select
          id={`${id}-source`}
          aria-describedby={`${id}-about`}
          value={choice ?? ""}
          onChange={(event) => setChoice((event.target.value || null) as SecondSource | null)}
          disabled={busy}
          className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg"
        >
          <option value="">Stop and say why</option>
          {SECOND_SOURCES.map((source) => (
            <option key={source} value={source} disabled={!usable(account, source)}>
              Go on with {secondModelLabel(source)}
              {usable(account, source) ? "" : " (set it up under Models)"}
            </option>
          ))}
        </select>
      </div>
      {saved && !usable(account, saved) && (
        <p role="status" className="text-sm font-medium">
          {secondModelLabel(saved)} is no longer set up under Models, so it cannot take over.
        </p>
      )}
      <Button size="sm" onClick={() => void save()} disabled={busy || choice === saved}>
        {busy ? "Saving…" : "Save second model"}
      </Button>
    </section>
  );
}
