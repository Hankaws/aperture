import { useCallback, useEffect, useRef, useState } from "react";
import { listJobs } from "./api";
import type { JobRecord } from "./types";

/** Load and poll only the active project's jobs; null means local/unassigned jobs. */
export function useJobs(enabled: boolean, projectId: string | null) {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const requestVersion = useRef(0);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setJobs([]);
      return [];
    }
    const version = ++requestVersion.current;
    setLoading(true);
    try {
      const next = await listJobs({ data: { projectId } });
      if (version === requestVersion.current) setJobs(next);
      return next;
    } catch {
      return [];
    } finally {
      if (version === requestVersion.current) setLoading(false);
    }
  }, [enabled, projectId]);

  useEffect(() => {
    if (!enabled) {
      requestVersion.current += 1;
      setJobs([]);
      return;
    }
    setJobs([]);
    void refresh();
  }, [enabled, refresh]);

  // A project switch can render once before the clearing effect runs. Never expose
  // the previous project's rows during that render.
  const visibleJobs = enabled
    ? jobs.filter((job) => job.projectId === projectId)
    : [];
  const live = visibleJobs.some(
    (j) => j.status === "queued" || j.status === "running",
  );
  useEffect(() => {
    if (!enabled || !live) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 2200);
    return () => window.clearInterval(id);
  }, [enabled, live, refresh]);

  return {
    jobs: visibleJobs,
    setJobs,
    loading,
    refresh,
    liveCount: visibleJobs.filter(
      (j) =>
        j.status === "queued" ||
        j.status === "running" ||
        j.status === "paused",
    ).length,
  };
}
