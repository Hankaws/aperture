import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listProjects } from "@/lib/projects/api";
import type { ProjectSummary } from "@/lib/projects/types";
import { createWorkspaceProject, switchWorkspaceProject } from "@/lib/workspace/sync-controller";
import { useWorkspace } from "@/lib/workspace/store";

/** Account-backed project selector for the editor's file tree. */
export function ProjectSwitcher() {
  const projectId = useWorkspace((state) => state.projectId);
  const workspaceName = useWorkspace((state) => state.name);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void listProjects()
      .then((rows) => {
        if (live) setProjects(rows);
      })
      .catch(() => {
        if (live) setProjects([]);
      });
    return () => {
      live = false;
    };
  }, [projectId]);

  async function selectProject(nextId: string) {
    if (!nextId || nextId === projectId || busy) return;
    setBusy(true);
    try {
      await switchWorkspaceProject(nextId);
      const rows = await listProjects();
      setProjects(rows);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not switch project.");
    } finally {
      setBusy(false);
    }
  }

  async function addProject() {
    const name = window.prompt("Name your new project");
    if (!name?.trim() || busy) return;
    setBusy(true);
    try {
      const project = await createWorkspaceProject(name);
      setProjects((rows) => [project, ...rows.filter((row) => row.id !== project.id)]);
      toast.success(`Created ${project.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create project.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-w-[8rem] flex-1 flex-wrap items-center gap-1 overflow-visible">
      <select
        aria-label="Switch project"
        className="h-8 w-8 min-w-8 shrink-0 truncate bg-transparent px-1 text-xs font-medium text-subtle disabled:opacity-50 sm:w-auto sm:min-w-24 sm:flex-1"
        value={projectId ?? ""}
        disabled={busy}
        onChange={(event) => void selectProject(event.target.value)}
      >
        {!projectId && <option value=""> {workspaceName} · Local </option>}
        {projects.map((project) => (
          <option key={project.id} value={project.id}>
            {project.name}
          </option>
        ))}
      </select>
      <Button
        variant="ghost"
        size="sm"
        className="h-7 w-7 min-w-7 shrink-0 px-0"
        aria-label="Create project"
        title="Create project"
        disabled={busy}
        onClick={() => void addProject()}
      >
        <Plus className="size-3.5" />
      </Button>
    </div>
  );
}
