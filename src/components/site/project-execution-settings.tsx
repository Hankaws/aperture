import { ProjectMemorySettings } from "./project-memory-settings";
import { ProjectSchedules } from "./project-schedules";
import { ProjectBudget } from "./project-budget";
import { ProjectSecondModel } from "./project-second-model";
import { Fragment, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import type { ProjectExecutionPolicy } from "@/lib/agent/execution-policy";
import {
  getProjectExecutionPolicy,
  listProjectExecutionPolicyEvents,
  listProjects,
  setProjectExecutionPolicy,
} from "@/lib/projects/api";
import type { ProjectExecutionPolicyEvent, ProjectSummary } from "@/lib/projects/types";

const OPTIONS: Array<{
  key: keyof ProjectExecutionPolicy;
  title: string;
  description: string;
}> = [
  {
    key: "allowScripts",
    title: "Run project scripts",
    description: "Allow the agent to run package scripts and project checks in the sandbox.",
  },
  {
    key: "allowExternalNetwork",
    title: "External network access",
    description:
      "Allow linked-page fetches and scripts to reach non-registry hosts. Package registries remain available for installs.",
  },
  {
    key: "allowMcp",
    title: "MCP integrations",
    description: "Allow the agent to discover and call connected MCP tools.",
  },
  {
    key: "allowBackgroundJobs",
    title: "Background jobs",
    description: "Allow this project to queue and resume unattended agent jobs.",
  },
];

const DEFAULT_POLICY: ProjectExecutionPolicy = {
  allowScripts: true,
  allowExternalNetwork: true,
  allowMcp: true,
  allowBackgroundJobs: true,
};

export function ProjectExecutionSettings() {
  const projectSelectId = useId();
  const [projectLoadError, setProjectLoadError] = useState(false);
  const [projectListRevision, setProjectListRevision] = useState(0);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [projectId, setProjectId] = useState("");
  const [policy, setPolicy] = useState<ProjectExecutionPolicy>(DEFAULT_POLICY);
  const [saved, setSaved] = useState<ProjectExecutionPolicy | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [events, setEvents] = useState<ProjectExecutionPolicyEvent[]>([]);
  const [loadingProjects, setLoadingProjects] = useState(true);
  const [loadingPolicy, setLoadingPolicy] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingProjects(true);
    setProjectLoadError(false);
    void listProjects()
      .then((rows) => {
        if (!active) return;
        setProjects(rows);
        setProjectId(rows[0]?.id ?? "");
      })
      .catch((error: unknown) => {
        if (active) {
          setProjectLoadError(true);
          toast.error(error instanceof Error ? error.message : "Could not load projects");
        }
      })
      .finally(() => {
        if (active) setLoadingProjects(false);
      });
    return () => {
      active = false;
    };
  }, [projectListRevision]);

  useEffect(() => {
    if (!projectId) {
      setSaved(null);
      setPolicy(DEFAULT_POLICY);
      return;
    }
    let active = true;
    setSaved(null);
    setPolicy(DEFAULT_POLICY);
    setLoadingPolicy(true);
    void getProjectExecutionPolicy({ data: { projectId } })
      .then((result) => {
        if (!active) return;
        if (!result) throw new Error("Project not found.");
        const next = {
          allowScripts: result.allowScripts,
          allowExternalNetwork: result.allowExternalNetwork,
          allowMcp: result.allowMcp,
          allowBackgroundJobs: result.allowBackgroundJobs,
        };
        setPolicy(next);
        setSaved(next);
      })
      .catch((error: unknown) => {
        if (active)
          toast.error(error instanceof Error ? error.message : "Could not load project policy");
      })
      .finally(() => {
        if (active) setLoadingPolicy(false);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    if (!projectId) {
      setEvents([]);
      return;
    }
    let active = true;
    setEvents([]);
    void listProjectExecutionPolicyEvents({ data: { projectId } })
      .then((rows) => {
        if (active) setEvents(rows);
      })
      .catch((error: unknown) => {
        if (active)
          toast.error(error instanceof Error ? error.message : "Could not load policy history");
      });
    return () => {
      active = false;
    };
  }, [projectId, historyRevision]);

  async function save() {
    if (!projectId) return;
    setSaving(true);
    try {
      const result = await setProjectExecutionPolicy({ data: { projectId, ...policy } });
      if (!result.ok) throw new Error(result.error);
      setSaved({ ...policy });
      setHistoryRevision((revision) => revision + 1);
      toast.success("Project execution policy saved");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save project policy");
    } finally {
      setSaving(false);
    }
  }

  const disabled = loadingProjects || loadingPolicy || saving || !projectId;
  return (
    <section className="space-y-4" aria-labelledby="project-execution-heading">
      <div>
        <h2 id="project-execution-heading" className="text-xl font-medium tracking-tight">
          Project execution permissions
        </h2>
        <p className="mt-1 max-w-xl text-sm text-muted">
          Choose which capabilities the agent may use in each project. These limits apply even when
          the autonomy mode allows independent work.
        </p>
        <p className="mt-2 max-w-xl text-xs text-subtle">
          Local model runs load these settings too; their scripts execute on this device.
        </p>
      </div>
      {projects.length > 0 ? (
        <>
          <div className="block max-w-sm space-y-1.5">
            <label htmlFor={projectSelectId} className="block text-sm font-medium">
              Project
            </label>
            <select
              id={projectSelectId}
              value={projectId}
              onChange={(event) => setProjectId(event.target.value)}
              disabled={loadingProjects || saving}
              className="h-10 w-full rounded-lg border border-border bg-surface px-3 text-sm text-fg"
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </div>
          <fieldset disabled={disabled} className="space-y-3">
            <legend className="text-sm font-medium">Allowed capabilities</legend>
            {OPTIONS.map((option) => (
              <label
                key={option.key}
                className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3"
              >
                <input
                  type="checkbox"
                  checked={policy[option.key]}
                  onChange={(event) =>
                    setPolicy((current) => ({
                      ...current,
                      [option.key]: event.target.checked,
                    }))
                  }
                  className="mt-1 accent-current"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-medium">{option.title}</span>
                  <span className="mt-1 block text-sm text-muted">{option.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              size="sm"
              onClick={() => void save()}
              disabled={
                disabled ||
                !saved ||
                OPTIONS.every((option) => policy[option.key] === saved[option.key])
              }
            >
              {saving ? "Saving…" : "Save project permissions"}
            </Button>
            {saved && OPTIONS.some((option) => policy[option.key] !== saved[option.key]) && (
              <span className="text-xs text-subtle">Unsaved change</span>
            )}
          </div>
          {/* One key for the group. Siblings that share a key are not all removed
              when it changes: React left the last project's panels on the page. */}
          {projectId && (
            <Fragment key={projectId}>
              <ProjectBudget projectId={projectId} />
              <ProjectSecondModel projectId={projectId} />
              <ProjectMemorySettings projectId={projectId} />
              <ProjectSchedules projectId={projectId} />
            </Fragment>
          )}
          {events.length > 0 && (
            <section className="space-y-2" aria-labelledby="project-policy-history-heading">
              <h3 id="project-policy-history-heading" className="text-sm font-medium">
                Recent permission changes
              </h3>
              <ol className="space-y-2">
                {events.map((event) => (
                  <li
                    key={event.id}
                    className="rounded-lg border border-border px-3 py-2 text-xs text-muted"
                  >
                    <time dateTime={event.createdAt}>
                      {new Date(event.createdAt).toLocaleString()}
                    </time>
                    <p className="mt-1">
                      Scripts {event.allowScripts ? "allowed" : "blocked"} · Network{" "}
                      {event.allowExternalNetwork ? "allowed" : "blocked"} · MCP{" "}
                      {event.allowMcp ? "allowed" : "blocked"} · Background jobs{" "}
                      {event.allowBackgroundJobs ? "allowed" : "blocked"}
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          )}
        </>
      ) : projectLoadError ? (
        <div className="space-y-2">
          <p role="alert" className="text-sm text-muted">
            Could not load saved projects.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setProjectListRevision((revision) => revision + 1)}
          >
            Retry loading projects
          </Button>
        </div>
      ) : (
        <p className="text-sm text-muted">
          {loadingProjects
            ? "Loading projects…"
            : "Create a project in the editor to configure its execution permissions."}
        </p>
      )}
    </section>
  );
}
