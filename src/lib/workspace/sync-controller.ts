/**
 * Drives account-backed project workspaces. The browser remains the local
 * cache; each server project has its own revisioned, encrypted snapshot.
 */
import { toast } from "sonner";
import {
  createProject,
  listProjects,
  loadProjectWorkspace,
  saveProjectWorkspace,
} from "@/lib/projects/api";
import type { ProjectSummary } from "@/lib/projects/types";
import {
  checkSyncLimits,
  decideSync,
  isDisposable,
  withoutSecrets,
  workspaceHash,
} from "./sync";
import { DEMO_SYNC_HASH, flushWorkspacePersist, useWorkspace } from "./store";
import type { SavedCopy } from "@/lib/agent/wire";

const SAVE_DEBOUNCE_MS = 2_500;

function snapshot() {
  const s = useWorkspace.getState();
  return {
    name: s.name,
    files: withoutSecrets(s.files),
    revision: s.revision,
    syncedHash: s.syncedHash,
  };
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let inFlight = false;
let inFlightPromise: Promise<void> | null = null;
let halted = false;
let savedCopy: SavedCopy | null = null;

export function savedBaseline(): SavedCopy | null {
  return savedCopy;
}

function stopForConflict(message: string, description: string) {
  halted = true;
  savedCopy = null;
  useWorkspace.getState().setSyncState("conflict");
  toast.error(message, { description, duration: 12_000 });
}

async function createAndSave(local: ReturnType<typeof snapshot>): Promise<void> {
  const project = await createProject({ data: { name: local.name } });
  useWorkspace.getState().setProjectId(project.id);
  const result = await saveProjectWorkspace({
    data: {
      projectId: project.id,
      files: local.files,
      baseRevision: 1,
    },
  });
  if (result.ok) {
    useWorkspace.getState().markSynced(result.revision, workspaceHash(local.name, local.files));
    savedCopy = { revision: result.revision, files: local.files };
    return;
  }
  if ("conflict" in result) {
    stopForConflict(
      "This project changed while it was being saved.",
      "Your local files are untouched. Reload the saved copy or resolve the conflict before continuing.",
    );
    return;
  }
  useWorkspace.getState().setSyncState("error");
  if ("error" in result) toast.error(result.error);
}

async function pushNow(): Promise<void> {
  if (halted) return;
  if (inFlight) {
    await inFlightPromise;
    const latest = snapshot();
    if (!halted && latest.syncedHash !== workspaceHash(latest.name, latest.files)) {
      await pushNow();
    }
    return;
  }
  const local = snapshot();
  if (Object.keys(local.files).length === 0) return;
  if (!useWorkspace.getState().projectId && isDisposable(local, DEMO_SYNC_HASH)) {
    useWorkspace.getState().setSyncState("local");
    return;
  }
  const limit = checkSyncLimits(local.files);
  if (limit) {
    useWorkspace.getState().setSyncState("error");
    return;
  }
  inFlight = true;
  useWorkspace.getState().setSyncState("saving");
  const operation = (async () => {
    try {
      const projectId = useWorkspace.getState().projectId;
      if (!projectId) {
        await createAndSave(local);
        return;
      }
      const result = await saveProjectWorkspace({
        data: {
          projectId,
          files: local.files,
          baseRevision: local.revision ?? 1,
        },
      });
      if (result.ok) {
        useWorkspace.getState().markSynced(result.revision, workspaceHash(local.name, local.files));
        savedCopy = { revision: result.revision, files: local.files };
        return;
      }
      savedCopy = null;
      if ("conflict" in result) {
        stopForConflict(
          "This project was saved from another device.",
          "Your local copy is untouched. Reload to take the saved copy, or resolve the conflict before saving.",
        );
        return;
      }
      useWorkspace.getState().setSyncState("error");
      if ("error" in result) toast.error(result.error);
    } catch {
      savedCopy = null;
      useWorkspace.getState().setSyncState("error");
    } finally {
      inFlight = false;
      inFlightPromise = null;
    }
  })();
  inFlightPromise = operation;
  await operation;
}

function scheduleSave() {
  if (halted) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void pushNow(), SAVE_DEBOUNCE_MS);
}

export async function flushWorkspaceSync(): Promise<void> {
  if (typeof window === "undefined") return;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  const state = useWorkspace.getState();
  if (!state.ready) state.hydrate();
  else flushWorkspacePersist();
  const current = useWorkspace.getState();
  if (!current.projectId && isDisposable(snapshot(), DEMO_SYNC_HASH)) return;
  await pushNow();
}

export function haltWorkspaceSync(): void {
  halted = true;
  savedCopy = null;
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

async function adoptProject(project: ProjectSummary): Promise<boolean> {
  const result = await loadProjectWorkspace({ data: { projectId: project.id } });
  if (!result) return false;
  useWorkspace.getState().adoptRemote(
    result.project.name,
    result.files,
    result.revision,
    project.id,
  );
  savedCopy = { revision: result.revision, files: result.files };
  halted = false;
  return true;
}

export async function createWorkspaceProject(name: string): Promise<ProjectSummary> {
  const current = useWorkspace.getState();
  if (current.projectId || !isDisposable(snapshot(), DEMO_SYNC_HASH)) {
    await flushWorkspaceSync();
  }
  const project = await createProject({ data: { name } });
  const result = await loadProjectWorkspace({ data: { projectId: project.id } });
  if (!result) throw new Error("Could not open the new project.");
  useWorkspace.getState().adoptRemote(
    result.project.name,
    result.files,
    result.revision,
    project.id,
  );
  savedCopy = { revision: result.revision, files: result.files };
  halted = false;
  return project;
}

export async function switchWorkspaceProject(projectId: string): Promise<void> {
  if (projectId === useWorkspace.getState().projectId) return;
  await flushWorkspaceSync();
  const projects = await listProjects();
  const project = projects.find((row) => row.id === projectId);
  if (!project) throw new Error("Project not found.");
  if (!(await adoptProject(project))) throw new Error("Could not load that project.");
}

export async function adoptSavedCopy(): Promise<void> {
  const projects = await listProjects();
  const currentId = useWorkspace.getState().projectId;
  const project = projects.find((row) => row.id === currentId) ?? projects[0];
  if (project) await adoptProject(project);
}

export async function overwriteSavedCopy(): Promise<void> {
  const projects = await listProjects();
  const currentId = useWorkspace.getState().projectId;
  const project = projects.find((row) => row.id === currentId) ?? projects[0];
  if (!project) return;
  const result = await loadProjectWorkspace({ data: { projectId: project.id } });
  if (!result) return;
  useWorkspace.setState({ revision: result.revision, projectId: project.id });
  halted = false;
  await pushNow();
}

export function startWorkspaceSync(): () => void {
  let stopped = false;
  let teardown: (() => void) | null = null;

  void (async () => {
    try {
      const projects = await listProjects();
      if (stopped) return;
      const local = snapshot();
      const storedId = useWorkspace.getState().projectId;
      let selected = projects.find((project) => project.id === storedId) ?? null;

      // A never-synced, non-demo local workspace is a new project, not an
      // overwrite of another project already stored in this account.
      if (
        !selected &&
        (storedId !== null || (local.revision === null && !isDisposable(local, DEMO_SYNC_HASH)))
      ) {
        if (storedId) {
          useWorkspace.setState({ projectId: null, revision: null, syncedHash: null });
        }
        await pushNow();
      } else {
        selected ??= projects[0] ?? null;
        if (!selected) {
          useWorkspace.getState().setSyncState("local");
        } else {
          const remote = await loadProjectWorkspace({ data: { projectId: selected.id } });
          if (!remote) throw new Error("Could not load the saved project.");
          const decision = decideSync(local, {
            name: remote.project.name,
            files: remote.files,
            revision: remote.revision,
          }, DEMO_SYNC_HASH);
          if (decision.kind === "adopt") {
            useWorkspace.getState().adoptRemote(
              remote.project.name,
              remote.files,
              remote.revision,
              selected.id,
            );
            savedCopy = { revision: remote.revision, files: remote.files };
          } else if (decision.kind === "push") {
            useWorkspace.setState({ projectId: selected.id, revision: remote.revision });
            await pushNow();
          } else if (decision.kind === "conflict") {
            stopForConflict(
              "A different copy of this project is saved to your account.",
              "Nothing has been overwritten. Choose which copy to keep from the status bar.",
            );
          } else {
            useWorkspace.setState({ projectId: selected.id });
            useWorkspace.getState().markSynced(
              remote.revision,
              workspaceHash(remote.project.name, remote.files),
            );
            savedCopy = { revision: remote.revision, files: remote.files };
          }
        }
      }
    } catch {
      useWorkspace.getState().setSyncState("local");
      return;
    }

    if (stopped) return;
    const unsubscribe = useWorkspace.subscribe((state, prev) => {
      if (state.projectId !== prev.projectId) savedCopy = null;
      if (state.files === prev.files && state.name === prev.name) return;
      if (workspaceHash(state.name, withoutSecrets(state.files)) === state.syncedHash) return;
      scheduleSave();
    });
    teardown = () => {
      unsubscribe();
      if (saveTimer) clearTimeout(saveTimer);
    };
  })();

  return () => {
    stopped = true;
    savedCopy = null;
    teardown?.();
    if (saveTimer) clearTimeout(saveTimer);
  };
}
