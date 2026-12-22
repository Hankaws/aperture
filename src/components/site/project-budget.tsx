import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { getProjectBudget, saveProjectBudget } from "@/lib/projects/api";
import { toast } from "sonner";

const fields = [
  ["daily_tokens", "Tokens per day", 1, 2000000000],
  ["daily_cents", "Estimated US cents per day", 1, 100000000],
  ["seconds", "Seconds per turn", 21, 240],
  ["parallel_jobs", "Concurrent background jobs", 1, 1000],
] as const;

export function ProjectBudget({ projectId }: { projectId: string }) {
  const fieldId = useId();
  const [row, setRow] = useState<Awaited<ReturnType<typeof getProjectBudget>> | null>(null);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setFailed(false);
    void getProjectBudget({ data: { projectId } })
      .then((r) => {
        if (active) setRow(r);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [projectId, revision]);
  function refresh() {
    setRow(null);
    setRevision((r) => r + 1);
  }
  if (failed) return <Button onClick={refresh}>Retry loading budget</Button>;
  if (!row) return <p className="text-sm text-muted">Loading budget…</p>;
  const ratio = Math.max(
    row.daily_tokens ? Number(row.tokens) / row.daily_tokens : 0,
    row.daily_cents ? Number(row.cents) / row.daily_cents : 0,
  );
  return (
    <form
      data-project-budget={projectId}
      aria-label="Server execution budget"
      className="space-y-3 border-t border-border pt-4"
      onSubmit={async (event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        // Never silently take the first value if a stale or duplicated DOM
        // form contains multiple inputs with the same budget field name.
        if (fields.some(([key]) => form.getAll(key).length !== 1)) {
          toast.error(
            "Could not identify the budget fields. Reload the saved budget and try again.",
          );
          return;
        }
        const value = (key: string) => (form.get(key) ? Number(form.get(key)) : null);
        setBusy(true);
        try {
          await saveProjectBudget({
            data: {
              projectId,
              daily_tokens: value("daily_tokens"),
              daily_cents: value("daily_cents"),
              seconds: value("seconds"),
              parallel_jobs: value("parallel_jobs"),
            },
          });
          toast.success("Project budget saved");
          refresh();
        } catch {
          toast.error("Could not save project budget");
        } finally {
          setBusy(false);
        }
      }}
    >
      <fieldset disabled={busy} className="space-y-3">
        <legend className="text-sm font-medium">Server execution budget</legend>
        <p className="text-sm text-muted">
          Today · {Number(row.tokens).toLocaleString()} estimated tokens · $
          {(Number(row.cents) / 100).toFixed(2)} estimated · {row.running} running jobs
        </p>
        {ratio >= 0.8 && (
          <p role="status" className="text-sm font-medium">
            {ratio >= 1
              ? "Daily limit reached. New paid turns may be blocked."
              : "At least 80% of a daily budget is in use."}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map(([key, label, min, max]) => (
            <div key={key} className="space-y-1 text-sm">
              <label htmlFor={fieldId + "-" + key}>{label}</label>
              <input
                id={fieldId + "-" + key}
                name={key}
                type="number"
                min={min}
                max={max}
                defaultValue={row[key] ?? ""}
                placeholder={key === "seconds" ? "21–240" : "No project limit"}
                className="block min-h-10 w-full rounded-lg border border-border bg-transparent px-3"
              />
            </div>
          ))}
        </div>
        <p className="text-xs text-muted">
          Leave blank to keep account and server limits. Daily usage resets at midnight UTC. Each
          model step needs room for its prompt and maximum reply. Estimates include reservations and
          may differ from invoices. Remote agents cannot run with daily limits.
        </p>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" size="sm">
            {busy ? "Saving…" : "Save budget"}
          </Button>
          <Button type="button" size="sm" onClick={refresh}>
            Reload saved budget and usage
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
