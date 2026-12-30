import { useState } from "react";
import { toast } from "sonner";
import { Clock, History, Pause, Play, Square, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cancelJob, pauseJob, resumeJob } from "@/lib/jobs/api";
import type { JobRecord } from "@/lib/jobs/types";
import { importPatch } from "@/lib/acp/import-patch";
import { useWorkspace } from "@/lib/workspace/store";
import { endedFigures, openJobInComposer } from "@/lib/jobs/open-job";
import { cn } from "@/lib/utils";
import { jobMemoryReceipt } from "@/lib/jobs/memory-receipt";
import { MemoryReceipt } from "./memory-receipt";
import { RunFiguresLine } from "./run-figures";
import { acpAgentNames } from "@/lib/acp/kinds";

export function JobsTray({
  jobs: allJobs,
  cap,
  liveCount,
  acp,
  onJobs,
}: {
  jobs: JobRecord[];
  cap: number;
  liveCount: number;
  acp: boolean;
  onJobs: (next: JobRecord[]) => void;
}) {
  const projectId = useWorkspace((s) => s.projectId);
  const jobs = allJobs.filter((job) => job.projectId === projectId);
  const [patchOpen, setPatchOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [patch, setPatch] = useState("");
  const pending = jobs.filter(
    (j) =>
      j.status === "queued" ||
      j.status === "running" ||
      j.status === "paused" ||
      (j.status === "done" && (j.edits?.length ?? 0) > 0),
  );
  const visible = pending.slice(0, 4);
  const history = jobs
    .filter((job) => job.status === "done" || job.status === "failed" || job.status === "stopped")
    .slice(0, 8);

  function applyPatch() {
    if (!importPatch(patch)) return;
    setPatch("");
    setPatchOpen(false);
  }

  return (
    <div className="border-t border-border">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-1.5">
        <p className="text-xs text-subtle">
          <Clock className="mr-1 inline size-3" />
          {liveCount}/{cap} background {cap === 1 ? "job" : "jobs"}
        </p>
        <button
          type="button"
          className="min-h-6 inline-flex items-center gap-1 px-1 text-xs text-muted hover:text-fg"
          aria-expanded={historyOpen}
          onClick={() => setHistoryOpen((open) => !open)}
        >
          <History className="size-3" />
          History ({history.length})
        </button>
        {acp && (
          <button
            type="button"
            className="min-h-6 px-1 text-xs text-muted hover:text-fg"
            onClick={() => setPatchOpen((v) => !v)}
          >
            Import patch
          </button>
        )}
      </div>
      {visible.length > 0 && (
        <ul className="space-y-1 px-3 pb-2">
          {visible.map((job) => (
            <li key={job.id} className="flex items-center gap-2 rounded-md bg-bg px-2 py-1">
              <span
                className={cn(
                  "size-1.5 shrink-0 rounded-full",
                  job.status === "running" || job.status === "queued"
                    ? "bg-accent"
                    : job.status === "paused"
                      ? "bg-muted"
                      : job.status === "done"
                        ? "bg-ok"
                        : "bg-danger",
                )}
              />
              <span className="min-w-0 flex-1 truncate text-xs text-muted" title={job.instruction}>
                {job.agentName ? `${job.agentName} · ` : ""}
                {job.instruction}
              </span>
              {job.status === "done" && job.edits && job.edits.length > 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-xs"
                  onClick={() => openJobInComposer(job)}
                >
                  Open
                </Button>
              )}
              {(job.status === "queued" || job.status === "paused") && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={job.status === "queued" ? "Pause job" : "Resume job"}
                  onClick={async () => {
                    try {
                      onJobs(
                        job.status === "queued"
                          ? await pauseJob({ data: { id: job.id, projectId: job.projectId } })
                          : await resumeJob({ data: { id: job.id, projectId: job.projectId } }),
                      );
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : "Could not update job");
                    }
                  }}
                >
                  {job.status === "queued" ? (
                    <Pause className="size-3" />
                  ) : (
                    <Play className="size-3 fill-current" />
                  )}
                </Button>
              )}
              {(job.status === "queued" || job.status === "running" || job.status === "paused") && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Stop job"
                  onClick={async () => {
                    try {
                      onJobs(await cancelJob({ data: { id: job.id, projectId: job.projectId } }));
                    } catch (error) {
                      toast.error(error instanceof Error ? error.message : "Could not stop");
                    }
                  }}
                >
                  <Square className="size-3 fill-current" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {historyOpen && (
        <div className="border-t border-border px-3 py-2">
          <p className="mb-2 text-xs font-medium text-subtle">Recent jobs in this project</p>
          {history.length === 0 ? (
            <p className="text-xs text-muted">No completed jobs yet.</p>
          ) : (
            <ul className="space-y-1">
              {history.map((job) => (
                <li key={job.id} className="min-w-0">
                  <div className="flex min-w-0 items-center gap-2 text-xs">
                    <span
                      className={cn("shrink-0", job.status === "done" ? "text-ok" : "text-muted")}
                    >
                      {job.status}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-muted" title={job.instruction}>
                      {job.instruction}
                    </span>
                    {job.status === "done" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-xs"
                        onClick={() => openJobInComposer(job)}
                      >
                        Open
                      </Button>
                    )}
                  </div>
                  <RunFiguresLine figures={endedFigures(job)} />
                  <MemoryReceipt receipt={jobMemoryReceipt(job, projectId)} projectId={projectId} />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {patchOpen && (
        <form
          className="px-3 pb-3"
          onSubmit={(e) => {
            e.preventDefault();
            applyPatch();
          }}
        >
          <Textarea
            value={patch}
            onChange={(e) => setPatch(e.target.value)}
            placeholder={`Paste a unified diff from ${acpAgentNames("or")}`}
            className="min-h-24 font-mono text-[12px]"
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setPatchOpen(false)}>
              <Trash2 className="size-3.5" />
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={!patch.trim()}>
              Stage diffs
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}
