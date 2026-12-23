import { useEffect, useMemo, useState } from "react";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/lib/workspace/store";
import { useIdeUi } from "@/lib/ui-store";
import type { JobRecord } from "@/lib/jobs/types";
import { pendingApprovals, type Inbox } from "@/lib/jobs/notifications";
import { listAgentNotifications, markJobNotificationsRead } from "@/lib/jobs/notification-api";

export function AgentNotifications({
  projectId,
  enabled,
  jobs,
  refresh,
  running,
}: {
  projectId: string | null;
  enabled: boolean;
  jobs: JobRecord[];
  refresh: () => Promise<JobRecord[]>;
  running: boolean;
}) {
  const messages = useWorkspace((s) => s.messages);
  const approvals = useMemo(() => pendingApprovals(messages, running), [messages, running]);
  const [inbox, setInbox] = useState<Inbox>({ jobs: [], warnings: [] });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const [failed, setFailed] = useState(false);
  const outcomes = jobs
    .filter((j) => j.status === "failed" || j.status === "done")
    .map((j) => j.id + j.finishedAt)
    .join(",");
  useEffect(() => {
    if (!enabled) {
      setInbox({ jobs: [], warnings: [] });
      setFailed(false);
      return;
    }
    let active = true,
      loading = false;
    async function load() {
      if (loading || document.visibilityState !== "visible") return;
      loading = true;
      try {
        const next = await listAgentNotifications({ data: { projectId } });
        if (active) {
          setInbox(next);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = window.setInterval(load, 30000);
    document.addEventListener("visibilitychange", load);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [enabled, projectId, revision, outcomes, running]);
  const notices = enabled ? inbox.jobs : [];
  const warnings = enabled ? inbox.warnings : [];
  const count = notices.length + warnings.length + approvals.length;
  async function markRead(ids: string[]) {
    setBusy(true);
    try {
      await markJobNotificationsRead({ data: { projectId, ids } });
      setInbox((current) => ({
        ...current,
        jobs: current.jobs.filter((j) => !ids.includes(j.id)),
      }));
      setRevision((n) => n + 1);
    } catch {
      toast.error("Could not mark notifications as read.");
    } finally {
      setBusy(false);
    }
  }
  function review(id: string) {
    setOpen(false);
    requestAnimationFrame(() => {
      if (useWorkspace.getState().projectId !== projectId) return;
      const card = document.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
      card?.focus({ preventScroll: true });
      card?.scrollIntoView({ block: "center" });
    });
  }
  if (!count && !failed && !open) return null;
  return (
    <section
      aria-label="Agent notifications"
      className="shrink-0 border-b border-border px-3 py-1 text-xs"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex min-h-8 w-full items-center gap-2 text-left font-medium text-fg"
        onClick={() => {
          if (!open && enabled) {
            setRevision((n) => n + 1);
            void refresh();
          }
          setOpen(!open);
        }}
      >
        <Bell aria-hidden className="size-3.5" />
        <span aria-live="polite">
          {count ? `Notifications (${count})` : "Notifications"}
          {approvals.length
            ? " · Approval needed"
            : warnings.length
              ? " · Budget warning"
              : notices.some((n) => n.event === "failed")
                ? " · Job failed"
                : notices.length
                  ? " · Job completed"
                  : failed
                    ? " · Offline"
                    : ""}
        </span>
        <span className="ml-auto text-muted">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="max-h-[30vh] space-y-2 overflow-y-auto pb-2">
          {failed && (
            <button
              type="button"
              className="min-h-8 underline"
              onClick={() => setRevision((n) => n + 1)}
            >
              Could not refresh. Retry
            </button>
          )}
          {!count && !failed && <p className="text-muted">No unread notifications.</p>}
          {approvals.map((a) => (
            <button
              type="button"
              className="block min-h-8 underline"
              key={a.id + a.label}
              onClick={() => review(a.id)}
            >
              {a.label}
            </button>
          ))}
          {warnings.map((w) => (
            <p key={w.resource} className="rounded-lg border border-border p-2">
              Daily {w.resource === "cost" ? "estimated cost" : "token"} limit{" "}
              {w.percent >= 100 ? "reached" : `at ${w.percent}%`}. Includes reservations. Resets at
              midnight UTC.
            </p>
          ))}
          {notices.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => {
                  setOpen(false);
                  void refresh();
                  useIdeUi.getState().setBoardOpen(true);
                }}
              >
                Agent board
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void markRead(notices.map((j) => j.id))}
              >
                Mark all jobs read
              </Button>
            </div>
          )}
          {notices.map((n) => {
            const job = jobs.find(
              (j) =>
                j.projectId === projectId &&
                j.id === n.jobId &&
                j.status === (n.event === "failed" ? "failed" : "done"),
            );
            return (
              <article key={n.id} className="rounded-lg border border-border p-2">
                <p className="font-medium">
                  Job {n.event} ·{" "}
                  <time dateTime={n.createdAt}>{new Date(n.createdAt).toLocaleString()}</time>
                </p>
                <p className="line-clamp-2 break-words text-muted">{job?.instruction || n.jobId}</p>
                {job?.error && <p className="mt-1 line-clamp-3 break-words">{job.error}</p>}
                <button
                  type="button"
                  className="min-h-8 underline"
                  disabled={busy}
                  onClick={() => void markRead([n.id])}
                >
                  Mark read
                </button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
