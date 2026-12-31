/** Browser adapter for the workspace synchronization engine. */
import { toast } from "sonner";
import { LocalUserData, SIGNED_IN_EVENT } from "@/lib/auth/local-user-data";
import {
  createProject,
  listProjects,
  loadProjectWorkspace,
  saveProjectWorkspace,
} from "@/lib/projects/api";
import { PROJECTS_EVENT, type KeptBy } from "./project";
import { saveSignedOutWork, type SignedOutWork } from "./signed-out-work";
import { oneAfterAnother } from "./one-tab";
import {
  DEMO_SYNC_HASH,
  doneInOtherTab,
  flushWorkspacePersist,
  knowOtherTab,
  useWorkspace,
} from "./store";
import { createWorkspaceSync } from "./sync-engine";
import { keepSecrets } from "./sync";
import { hydrateProjectOnce } from "./use-project-face";

const create = (name: string) => createProject({ data: { name } });
const save = (data: Parameters<typeof saveProjectWorkspace>[0]["data"]) =>
  saveProjectWorkspace({ data });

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
  confirmLoss: () =>
    window.confirm(
      "This project is not in your account any more, so its files and Composer history are only in this browser. Leave them behind? Download the files first if you want to keep them.",
    ),
  list: () => listProjects(),
  create,
  load: (projectId) => loadProjectWorkspace({ data: { projectId } }),
  save,
  notify: (message, description) => toast.error(message, { description, duration: 12_000 }),
  demoHash: DEMO_SYNC_HASH,
  elsewhere: doneInOtherTab,
  inTurn: (instance, work) =>
    oneAfterAnother(`aperture-first-save-${instance}`, async () => {
      knowOtherTab();
      const saved = await work();
      // The tab whose turn is next reads it from the browser.
      flushWorkspacePersist();
      return saved;
    }),
});

export const savedBaseline = engine.savedBaseline;
/** Tries an unsaved project again. `asked` when the person clicked for it. */
export const retryWorkspaceSave = engine.retry;
export const saveWorkspaceNow = engine.saveNow;

/** Longer than a save takes. Without an answer by then, the connection is as good as gone. */
const LAST_SAVE_MS = 5_000;

/** Saves what was typed last, and says who has the open project once another one is in its place. */
export async function whoKeepsIt(): Promise<KeptBy> {
  const late = new Promise<false>((resolve) => setTimeout(() => resolve(false), LAST_SAVE_MS));
  const saved = await Promise.race([engine.saveNow(), late]);
  const { projectId, syncState } = useWorkspace.getState();
  if (!saved && projectId) return "unsaved";
  if (saved && syncState === "saved") return "account";
  // With an ID it is in an account: this page has only not looked yet what is there.
  return projectId ? "unknown" : "browser";
}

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

/** Saves what is not saved yet, for signing out. False when some of it is only in this browser. */
export async function flushWorkspaceSync(): Promise<boolean> {
  if (typeof window === "undefined") return true;
  // On a page that never showed the project, writing it first would put the starter in its place.
  hydrateProjectOnce();
  flushWorkspacePersist();
  return engine.flushForSignOut();
}

function saySignedOutWork(work: SignedOutWork) {
  if ("refused" in work) {
    toast.error("What you made while signed out is not saved.", {
      description: `“${work.name}” is still in this browser. ${work.refused}`,
      duration: 12_000,
    });
    return;
  }
  const secrets = work.lostSecrets ? " Secret files, such as .env, are not kept there." : "";
  toast.success("What you made while signed out is saved.", {
    description: `It is now the project “${work.name}” in your account.${secrets}`,
    duration: 12_000,
    action: {
      label: "Open it",
      onClick: () =>
        void switchWorkspaceProject(work.projectId).catch((error: unknown) =>
          toast.error(error instanceof Error ? error.message : "Could not switch project."),
        ),
    },
  });
}

/** Saves what this person made here while they were signed out, and says what became of it. */
export async function keepSignedOutWork(userId: string): Promise<void> {
  const stores = LocalUserData.browser();
  const { local } = stores;
  // Until this browser's data is theirs, it may be somebody else's.
  if (!local || !LocalUserData.isOf(stores, userId)) return;
  const work = () => saveSignedOutWork({ store: local, demoHash: DEMO_SYNC_HASH, create, save });
  // One tab at a time: two that open together would each make the project.
  const done = await (navigator.locks?.request("aperture-signed-out-work", work) ?? work());
  if (done.length === 0) return;
  window.dispatchEvent(new Event(PROJECTS_EVENT));
  done.forEach(saySignedOutWork);
}
