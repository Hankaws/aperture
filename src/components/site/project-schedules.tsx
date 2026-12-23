import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listSchedules, createSchedule, changeSchedule } from "@/lib/jobs/schedule-api";

export function ProjectSchedules({ projectId }: { projectId: string }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof listSchedules>> | null>(null);
  const [revision, refresh] = useState(0);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [cadence, setCadence] = useState("1440");
  useEffect(() => {
    let active = true;
    setFailed(false);
    void listSchedules({ data: { projectId } })
      .then((r) => {
        if (active) setData(r);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [projectId, revision]);
  async function save(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
      refresh((n) => n + 1);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not update schedule.");
    } finally {
      setBusy(false);
    }
  }
  if (failed) return <Button onClick={() => refresh((n) => n + 1)}>Retry loading schedules</Button>;
  if (!data) return <p className="text-sm text-muted">Loading schedules…</p>;
  return (
    <section className="space-y-3 border-t border-border pt-4" aria-label="Recurring tasks">
      <h3 className="text-sm font-medium">Recurring tasks</h3>
      <p className="text-xs text-muted">
        Runs Composer on the latest saved project in Autonomous mode with background jobs enabled.
        Usage counts toward your budget. Review results on the agent board.
      </p>
      {!data.configured ? (
        <p className="text-sm text-muted">
          The server administrator must configure the scheduler before tasks can run.
        </p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const values = new FormData(form);
            void save(async () => {
              await createSchedule({
                data: {
                  projectId,
                  instruction: String(values.get("task")),
                  firstRun: new Date(String(values.get("start"))).toISOString(),
                  everyMinutes: Number(cadence === "custom" ? values.get("minutes") : cadence),
                },
              });
              form.reset();
              setCadence("1440");
              toast.success("Task scheduled");
            });
          }}
        >
          <label className="block text-sm">
            Task
            <textarea
              required
              name="task"
              maxLength={8000}
              className="mt-1 block w-full rounded-lg border border-border bg-transparent p-2"
              placeholder="Review recent changes and suggest tests"
            />
          </label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="min-w-0 text-sm">
              First run (local time)
              <input
                name="start"
                type="datetime-local"
                required
                className="mt-1 block min-h-10 w-full min-w-0 rounded-lg border border-border bg-bg px-2"
              />
            </label>
            <label className="text-sm">
              Repeat
              <select
                className="mt-1 block min-h-10 w-full rounded-lg border border-border bg-bg px-2"
                value={cadence}
                onChange={(e) => setCadence(e.target.value)}
              >
                <option value="1440">Daily</option>
                <option value="10080">Weekly</option>
                <option value="custom">Custom interval</option>
              </select>
            </label>
            {cadence === "custom" && (
              <label className="text-sm">
                Minutes between runs
                <input
                  name="minutes"
                  type="number"
                  min={15}
                  max={525600}
                  required
                  defaultValue={60}
                  className="mt-1 block min-h-10 w-full rounded-lg border border-border bg-transparent px-2"
                />
              </label>
            )}
          </div>
          <p className="text-xs text-muted">
            Intervals use UTC. Local times can shift with daylight saving. Missed runs are combined
            into one.
          </p>
          <Button type="submit" size="sm" disabled={busy}>
            Schedule task
          </Button>
        </form>
      )}
      {data.tasks.map((task) => (
        <article key={task.id} className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <p className="line-clamp-3 break-words">{task.instruction}</p>
          <p className="text-xs text-muted">
            {task.minutes === 1440
              ? "Daily"
              : task.minutes === 10080
                ? "Weekly"
                : `Every ${task.minutes} min`}{" "}
            ·{" "}
            {!task.enabled
              ? "Paused"
              : !task.allowed
                ? "Waiting for project permissions"
                : "Next due " + new Date(task.next).toLocaleString()}
          </p>
          {task.last && (
            <p className="text-xs text-muted">Last queued {new Date(task.last).toLocaleString()}</p>
          )}
          <div className="flex flex-wrap gap-2">
            {([task.enabled ? "pause" : "resume", "delete"] as const).map((action) => (
              <Button
                key={action}
                size="sm"
                type="button"
                disabled={busy}
                onClick={() => {
                  if (
                    action === "delete" &&
                    !window.confirm("Delete this schedule? A running task will finish.")
                  )
                    return;
                  void save(() => changeSchedule({ data: { projectId, id: task.id, action } }));
                }}
              >
                {action === "pause" ? "Pause" : action === "resume" ? "Resume" : "Delete"}
              </Button>
            ))}
          </div>
        </article>
      ))}
      {data.tasks.length > 0 && (
        <p className="text-xs text-muted">
          Pausing cancels pending runs. Active runs finish. Resuming starts a fresh interval.
        </p>
      )}
    </section>
  );
}
