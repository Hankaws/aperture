import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { deleteProject, listSavedProjects } from "@/lib/projects/api";
import { MAX_ACCOUNT_BYTES, MAX_PROJECTS } from "@/lib/projects/limits";
import type { SavedProject } from "@/lib/projects/types";
import { flushWorkspacePersist, forgetProject, useWorkspace } from "@/lib/workspace/store";

/** Never "0 MB": a project always takes some room. */
function megabytes(bytes: number): string {
  const mb = Math.round(bytes / 100_000) / 10;
  return `${mb < 0.1 ? "under 0.1" : mb} MB`;
}

function day(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Settings → Plan: the projects the account keeps, with a way to delete one. */
export function SavedProjects() {
  const [projects, setProjects] = useState<SavedProject[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const openId = useWorkspace((s) => s.projectId);

  useEffect(() => {
    let live = true;
    setFailed(false);
    void listSavedProjects()
      .then((rows) => {
        if (live) setProjects(rows);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [tries]);

  async function remove(project: SavedProject) {
    const open = useWorkspace.getState();
    const here = open.projectId === project.id;
    if (here && open.agentRunning) {
      toast.error("Wait for the agent to finish in this project before you delete it.");
      return;
    }
    const also = here
      ? " It is open in this browser, so its copy here goes too, with secret files like .env and its Composer history."
      : " A browser that has it open keeps its copy until you open another project there.";
    if (
      !window.confirm(
        `Delete “${project.name}” from your account? Its files, notes, teams, schedules and background tasks go for good.${also}`,
      )
    )
      return;
    setBusy(project.id);
    try {
      await deleteProject({ data: { projectId: project.id } });
      // The editor would otherwise open on a project the account does not have any more.
      if (useWorkspace.getState().projectId === project.id) {
        useWorkspace.getState().loadDemo();
        flushWorkspacePersist();
      }
      forgetProject(project.id);
      setProjects((rows) => rows?.filter((row) => row.id !== project.id) ?? null);
      toast.success(`Deleted ${project.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not delete the project");
    } finally {
      setBusy(null);
    }
  }

  const used = projects?.reduce((sum, project) => sum + project.bytes, 0) ?? 0;

  return (
    <section
      aria-label="Saved projects"
      className="mt-8 rounded-2xl border border-border bg-surface p-5"
    >
      <h2 className="text-lg font-medium tracking-tight">Saved projects</h2>
      <p className="mt-1 max-w-xl text-sm text-muted">
        Every repository, folder or zip you open is saved to your account as a project, up to{" "}
        {MAX_PROJECTS} projects and {megabytes(MAX_ACCOUNT_BYTES)}. They do not expire. Delete the
        ones you no longer need.
      </p>

      {failed ? (
        <div className="mt-4">
          <p className="text-sm text-muted">Could not load your projects.</p>
          <Button
            className="mt-3"
            size="sm"
            variant="outline"
            onClick={() => setTries((n) => n + 1)}
          >
            Retry
          </Button>
        </div>
      ) : !projects ? (
        <Skeleton className="mt-4 h-16 rounded-xl" />
      ) : projects.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No saved projects yet.</p>
      ) : (
        <>
          <p className="mt-4 text-xs text-subtle">
            {projects.length} of {MAX_PROJECTS} projects, {megabytes(used)} of{" "}
            {megabytes(MAX_ACCOUNT_BYTES)}.
          </p>
          <ul className="mt-2 max-h-96 space-y-2 overflow-y-auto" aria-label="Projects">
            {projects.map((project) => (
              <li
                key={project.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-border p-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{project.name}</p>
                  <p className="truncate text-xs text-subtle">
                    Saved {day(project.updatedAt)}, {megabytes(project.bytes)}
                    {project.id === openId ? ", open in this browser" : ""}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy !== null}
                  onClick={() => void remove(project)}
                  aria-label={`Delete ${project.name}`}
                >
                  {busy === project.id ? "Deleting…" : "Delete"}
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
