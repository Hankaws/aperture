import { useCallback, useEffect, useState } from "react";
import { listJobs } from "./api";
import type { JobRecord } from "./types";

/** Load and poll only the active project's jobs; null means local/unassigned jobs. */
export function useJobs(enabled: boolean, projectId: string | null) {
  const [jobs, setJobs] = useState<JobRecord[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled) {
      setJobs([]);
      return [];
    }
    setLoading(true);
    try {
      const next = await listJobs({ data: { projectId } });
      setJobs(next);
      return next;
    } catch {
      return [];
    } finally {
      setLoading(false);
    }
  }, [enabled, projectId]);

  useEffect(() => {
    if (!enabled) {
      setJobs([]);
      return;
    }
    void refresh();
  }, [enabled, refresh]);

  const live = jobs.some((j) => j.status === "queued" || j.status === "running");
  useEffect(() => {
    if (!enabled || !live) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 2200);
    return () => window.clearInterval(id);
  }, [enabled, live, refresh]);

  return {
    jobs,
    setJobs,
    loading,
    refresh,
    liveCount: jobs.filter((j) => j.status === "queued" || j.status === "running").length,
  };
}
