/** Browser adapter for the workspace synchronization engine. */
import { toast } from "sonner";
import { SIGNED_IN_EVENT } from "@/lib/auth/local-user-data";
import {
  createProject,
  listProjects,
  loadProjectWorkspace,
  saveProjectWorkspace,
} from "@/lib/projects/api";
import { DEMO_SYNC_HASH, flushWorkspacePersist, useWorkspace } from "./store";
import { createWorkspaceSync } from "./sync-engine";
import { keepSecrets } from "./sync";

const engine = createWorkspaceSync({
  read: useWorkspace.getState,
  subscribe: useWorkspace.subscribe,
  bind: (projectId, revision, syncedHash) => {
    useWorkspace.setState({ projectId, revision, syncedHash });
    flushWorkspacePersist();
  },
  markSynced: (revision, hash) => useWorkspace.getState().markSynced(revision, hash),
  sent: (sentSaves) => {
    useWorkspace.setState({ sentSaves });
    flushWorkspacePersist();
  },
  state: (state) => useWorkspace.getState().setSyncState(state),
  adopt: ({ project, files, revision }) =>
    useWorkspace.getState().adoptRemote(project.name, files, revision, project.id),
  confirmDeparture: (targetId) => {
    const state = useWorkspace.getState();
    if (state.projectId === targetId) return true;
    if (
      !Object.keys(keepSecrets(state.files)).length &&
      !state.messages.length &&
      !state.checkpoints.length &&
      !state.commits.length &&
      !state.copies.length
    )
      return true;
    return window.confirm(
      "The account saves your non-secret project files only. Local secret files, Composer history, pending edits and checkpoints will not transfer to the other project. Export anything you want to keep before leaving. Continue?",
    );
  },
  list: () => listProjects(),
  create: (name) => createProject({ data: { name } }),
  load: (projectId) => loadProjectWorkspace({ data: { projectId } }),
  save: (data) => saveProjectWorkspace({ data }),
  notify: (message, description) => toast.error(message, { description, duration: 12_000 }),
  demoHash: DEMO_SYNC_HASH,
});

export const savedBaseline = engine.savedBaseline;
/** Tries an unsaved project again. `asked` when the person clicked for it. */
export const retryWorkspaceSave = engine.retry;

export function startWorkspaceSync(): () => void {
  const stop = engine.start();
  const online = () => void engine.retry();
  window.addEventListener("online", online);
  window.addEventListener(SIGNED_IN_EVENT, engine.signedIn);
  return () => {
    window.removeEventListener("online", online);
    window.removeEventListener(SIGNED_IN_EVENT, engine.signedIn);
    stop();
  };
}
export const haltWorkspaceSync = engine.halt;
export const createWorkspaceProject = engine.createProject;
export const switchWorkspaceProject = engine.switchProject;
export const adoptSavedCopy = () => engine.resolveConflict(false);
export const overwriteSavedCopy = () => engine.resolveConflict(true);

export async function flushWorkspaceSync(): Promise<void> {
  if (typeof window === "undefined") return;
  const state = useWorkspace.getState();
  if (!state.ready) state.hydrate();
  else flushWorkspacePersist();
  await engine.flushForSignOut();
}
