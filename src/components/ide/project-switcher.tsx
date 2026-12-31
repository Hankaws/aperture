import { useEffect, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  getProjectAutonomyMode,
  listProjects,
  renameProject,
  setProjectAutonomyMode,
  clearProjectAutonomyOverride,
} from "@/lib/projects/api";
import type { ProjectSummary } from "@/lib/projects/types";
import type { AutonomyMode } from "@/lib/agent/autonomy";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { createWorkspaceProject, switchWorkspaceProject } from "@/lib/workspace/sync-controller";
import { PROJECTS_EVENT } from "@/lib/workspace/project";
import { useWorkspace } from "@/lib/workspace/store";

type ProjectModeChoice = "inherit" | AutonomyMode;

/** Account-backed project selector and project-scoped controls. */
export function ProjectSwitcher() {
  const projectId = useWorkspace((state) => state.projectId);
  const workspaceName = useWorkspace((state) => state.name);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [busy, setBusy] = useState(false);
  const [projectMode, setProjectMode] = useState<ProjectModeChoice>("inherit");
  const [held, setHeld] = useState(false);
  const { user, isPending } = useCurrentUserState();
  const navigate = useNavigate();

  async function refreshProjects() {
    const rows = await listProjects();
    setProjects(rows);
  }

  useEffect(() => {
    let live = true;
    const read = () =>
      void listProjects()
        .then((rows) => {
          if (live) setProjects(rows);
        })
        .catch(() => {
          if (live) setProjects([]);
        });
    read();
    window.addEventListener(PROJECTS_EVENT, read);
    return () => {
      live = false;
      window.removeEventListener(PROJECTS_EVENT, read);
    };
  }, [projectId]);

  useEffect(() => {
    let live = true;
    setProjectMode("inherit");
    setHeld(false);
    if (!projectId) return;
    void getProjectAutonomyMode({ data: { projectId } })
      .then((result) => {
        if (!live || !result) return;
        setProjectMode(result.projectMode ?? "inherit");
        setHeld(result.held);
      })
      .catch((error) => {
        if (live) {
          toast.error(error instanceof Error ? error.message : "Could not load project policy.");
        }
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
      await refreshProjects();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not switch project.");
    } finally {
      setBusy(false);
    }
  }

  async function addProject() {
    // Said before a name is asked for, not after.
    if (!user && !isPending && !projectId) {
      toast("Sign in to create a project", {
        description:
          "Without an account, open a folder or a repository. This browser keeps the last three before it.",
        action: {
          label: "Sign in",
          onClick: () => void navigate({ to: "/login", search: { next: "/app" } }),
        },
      });
      return;
    }
    const name = window.prompt("Name your new project");
    if (!name?.trim() || busy) return;
    setBusy(true);
    try {
      const project = await createWorkspaceProject(name);
      setProjects((rows) => [project, ...rows.filter((row) => row.id !== project.id)]);
      setProjectMode("inherit");
      toast.success(`Created ${project.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not create project.");
    } finally {
      setBusy(false);
    }
  }

  async function renameCurrentProject() {
    if (!projectId || busy) return;
    const current = projects.find((project) => project.id === projectId);
    const name = window.prompt("Rename project", current?.name ?? workspaceName);
    if (!name?.trim()) return;
    setBusy(true);
    try {
      const instance = useWorkspace.getState().workspaceInstanceId;
      const renamed = await renameProject({ data: { projectId, name } });
      if (!renamed) throw new Error("Project not found.");
      setProjects((rows) => rows.map((row) => (row.id === projectId ? renamed : row)));
      const current = useWorkspace.getState();
      if (current.projectId === projectId && current.workspaceInstanceId === instance)
        useWorkspace.setState({ name: renamed.name });
      toast.success(`Renamed to ${renamed.name}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not rename project.");
    } finally {
      setBusy(false);
    }
  }

  async function changeProjectMode(value: ProjectModeChoice) {
    if (!projectId || busy) return;
    setBusy(true);
    try {
      const instance = useWorkspace.getState().workspaceInstanceId;
      const result =
        value === "inherit"
          ? await clearProjectAutonomyOverride({ data: { projectId } })
          : await setProjectAutonomyMode({ data: { projectId, mode: value } });
      if (!result) throw new Error("Project not found.");
      const current = useWorkspace.getState();
      if (current.projectId === projectId && current.workspaceInstanceId === instance) {
        setProjectMode(result.projectMode ?? "inherit");
        setHeld(result.held);
      }
      toast.success(
        value === "inherit" ? "Using account autonomy default" : "Project autonomy saved",
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save project autonomy.");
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
        {/* A project the account no longer has is in no list: without its own line, the first one
            of the list would look like the open one, and could not be chosen. */}
        {!projects.some((project) => project.id === projectId) && (
          <option value={projectId ?? ""}>
            {projectId ? workspaceName : `${workspaceName} · Local`}
          </option>
        )}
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
      <Button
        variant="ghost"
        size="sm"
        className="size-7 shrink-0 px-0"
        aria-label="Rename current project"
        title="Rename current project"
        disabled={busy || !projectId}
        onClick={() => void renameCurrentProject()}
      >
        <Pencil className="size-3.5" />
      </Button>
      {projectId && (
        <select
          aria-label="Project autonomy"
          className="h-8 w-6 min-w-6 shrink-0 bg-transparent px-1 text-[11px] text-subtle disabled:opacity-50 sm:w-28 sm:min-w-24"
          value={projectMode}
          disabled={busy}
          onChange={(event) => void changeProjectMode(event.target.value as ProjectModeChoice)}
          title="Project autonomy override"
        >
          <option value="inherit">Account default</option>
          <option value="manual">Manual</option>
          <option value="supervised">Supervised</option>
          <option value="autonomous">Autonomous</option>
        </select>
      )}
      {projectId && held && (
        <Link
          to="/settings"
          search={{ tab: "agents" }}
          className="basis-full px-1 py-1 text-xs text-fg underline underline-offset-2"
        >
          Restored from a backup and running as Manual. Confirm its settings.
        </Link>
      )}
    </div>
  );
}
