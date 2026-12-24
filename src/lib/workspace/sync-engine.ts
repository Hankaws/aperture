import type {
  ProjectSummary,
  ProjectWorkspace,
  ProjectWorkspaceSaveResult,
} from "../projects/types.ts";
import {
  checkSyncLimits,
  decideSync,
  isDisposable,
  withoutSecrets,
  workspaceHash,
  type LocalSnapshot,
  type SyncState,
} from "./sync.ts";

export type SyncView = LocalSnapshot & {
  workspaceInstanceId: string;
  projectId: string | null;
  agentRunning: boolean;
  messages?: readonly unknown[];
  checkpoints?: readonly unknown[];
  commits?: readonly unknown[];
  copies?: readonly unknown[];
};

type Baseline = { revision: number; files: Record<string, string> };
type Scope = Pick<SyncView, "workspaceInstanceId" | "projectId">;

type Ports = {
  read: () => SyncView;
  subscribe: (listener: (state: SyncView, previous: SyncView) => void) => () => void;
  bind: (projectId: string | null, revision: number | null, syncedHash: string | null) => void;
  markSynced: (revision: number, hash: string) => void;
  state: (state: SyncState) => void;
  adopt: (remote: ProjectWorkspace) => void;
  confirmDeparture: (targetId: string) => boolean;
  list: () => Promise<ProjectSummary[]>;
  create: (name: string) => Promise<ProjectSummary>;
  load: (projectId: string) => Promise<ProjectWorkspace | null>;
  save: (data: {
    projectId: string;
    files: Record<string, string>;
    baseRevision: number;
  }) => Promise<ProjectWorkspaceSaveResult>;
  notify: (message: string, description?: string) => void;
  demoHash: string;
  debounceMs?: number;
};

/** How many saves without an answer are kept to recognise. */
const UNANSWERED = 10;

const sameText = (a: Record<string, string>, b: Record<string, string>) => {
  const paths = Object.keys(a);
  return paths.length === Object.keys(b).length && paths.every((path) => a[path] === b[path]);
};

/**
 * Runs one browser sync lifecycle. Every async completion belongs to the
 * exact workspace instance and project it started in, never to a name or
 * whichever project happens to be open when the response comes back.
 */
export function createWorkspaceSync(ports: Ports) {
  let epoch = 0;
  let active = false;
  let ready = false;
  let detachedFlushAllowed = false;
  let intent = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribe: (() => void) | null = null;
  let blocked: string | null = null;
  const flights = new Map<string, Promise<boolean>>();
  // Saves that got no answer: the server may have kept one of them.
  let unanswered: Parameters<Ports["save"]>[0][] = [];
  let baseline: { epoch: number; view: Scope; copy: Baseline } | null = null;

  const local = (view: SyncView): LocalSnapshot => ({
    name: view.name,
    files: withoutSecrets(view.files),
    revision: view.revision,
    syncedHash: view.syncedHash,
  });
  const hash = (view: SyncView) => workspaceHash(view.name, withoutSecrets(view.files));
  const live = (token: number) => active && epoch === token;
  const sameInstance = (view: Scope, token: number) =>
    live(token) && ports.read().workspaceInstanceId === view.workspaceInstanceId;
  const sameScope = (view: Scope, token: number) =>
    sameInstance(view, token) && ports.read().projectId === view.projectId;
  const sameContent = (view: SyncView, token: number) => {
    const now = ports.read();
    return (
      sameScope(view, token) &&
      now.files === view.files &&
      now.name === view.name &&
      now.revision === view.revision &&
      now.messages === view.messages &&
      now.checkpoints === view.checkpoints &&
      now.commits === view.commits &&
      now.copies === view.copies
    );
  };
  const clean = (view: SyncView) =>
    view.projectId
      ? view.revision !== null && view.syncedHash === hash(view)
      : isDisposable(local(view), ports.demoHash);

  function remember(view: SyncView, token: number, copy: Baseline) {
    if (sameScope(view, token))
      baseline = {
        view: { workspaceInstanceId: view.workspaceInstanceId, projectId: view.projectId },
        epoch: token,
        copy,
      };
  }

  function savedBaseline(): Baseline | null {
    return baseline && sameScope(baseline.view, baseline.epoch) ? baseline.copy : null;
  }

  function clearTimer() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  }

  function schedule() {
    clearTimer();
    const view = ports.read();
    const token = epoch;
    if (!active || !ready || blocked === view.workspaceInstanceId || clean(view)) return;
    timer = setTimeout(() => {
      timer = null;
      if (sameScope(view, token)) void saveOnce();
    }, ports.debounceMs ?? 2_500);
  }

  function fail(view: SyncView, token: number, message?: string, conflict = false) {
    if (!sameScope(view, token)) return;
    baseline = null;
    if (conflict) blocked = view.workspaceInstanceId;
    ports.state(conflict ? "conflict" : "error");
    if (message) ports.notify(message, "Your local files are untouched.");
  }

  async function send(data: Parameters<Ports["save"]>[0]) {
    try {
      return await ports.save(data);
    } catch (error) {
      unanswered = [...unanswered, data].slice(-UNANSWERED);
      throw error;
    }
  }

  /** Whether the saved copy is this browser's own save, whose answer never came. */
  const isOwnSave = (projectId: string, baseRevision: number, saved: ProjectWorkspace) =>
    saved.revision === baseRevision + 1 &&
    unanswered.some(
      (sent) =>
        sent.projectId === projectId &&
        sent.baseRevision === baseRevision &&
        sameText(sent.files, saved.files),
    );

  async function write(view: SyncView, token: number): Promise<boolean> {
    let scope = view;
    const files = withoutSecrets(view.files);
    const savedHash = workspaceHash(view.name, files);
    try {
      let projectId = view.projectId;
      let revision = view.revision;
      if (!projectId) {
        const project = await ports.create(view.name);
        // A stopped lifecycle must never initiate another authenticated write.
        if (!live(token)) return false;
        projectId = project.id;
        revision = 1;
        // If a local import opened while the request was away, finish only
        // the captured old snapshot in its own newly created project.
        if (sameScope(view, token)) ports.bind(projectId, revision, null);
        scope = { ...view, projectId, revision, syncedHash: null };
      }
      if (revision === null) {
        fail(scope, token, "The saved revision is unknown. Reload the project before saving.");
        return false;
      }
      if (!live(token)) return false;
      let result = await send({ projectId, files, baseRevision: revision });
      if ("conflict" in result && isOwnSave(projectId, revision, result.workspace)) {
        if (!live(token)) return false;
        result = await send({ projectId, files, baseRevision: result.workspace.revision });
      }
      if (!result.ok) {
        fail(
          scope,
          token,
          "conflict" in result ? "This project was saved from another device." : result.error,
          "conflict" in result,
        );
        return false;
      }
      if (sameScope(scope, token)) {
        // Mark precisely the snapshot sent, not edits made during the save.
        ports.markSynced(result.revision, savedHash);
        remember(scope, token, { revision: result.revision, files });
        if (!clean(ports.read())) schedule();
      }
      return true;
    } catch {
      fail(scope, token, "Could not save this project.");
      return false;
    }
  }

  function saveOnce(): Promise<boolean> {
    const view = ports.read();
    const token = epoch;
    if (!active || blocked === view.workspaceInstanceId) return Promise.resolve(false);
    const key = `${token}:${view.workspaceInstanceId}`;
    const existing = flights.get(key);
    if (existing) return existing;
    if (clean(view)) return Promise.resolve(true);
    const limit = checkSyncLimits(withoutSecrets(view.files));
    if (limit) {
      fail(view, token, limit.error);
      return Promise.resolve(false);
    }
    ports.state("saving");
    const operation = write(view, token).finally(() => {
      flights.delete(key);
    });
    flights.set(key, operation);
    return operation;
  }

  /** Flush only this workspace; do not retry a failed save or chase a new project. */
  async function flush(): Promise<boolean> {
    clearTimer();
    const view = ports.read();
    const token = epoch;
    if (!active) return false;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (!sameInstance(view, token) || blocked === view.workspaceInstanceId) return false;
      const flight = flights.get(`${token}:${view.workspaceInstanceId}`);
      if (!flight && clean(ports.read())) return true;
      if (!(await (flight ?? saveOnce()))) return false;
    }
    return sameInstance(view, token) && clean(ports.read());
  }

  function adopt(remote: ProjectWorkspace, token: number) {
    clearTimer();
    blocked = null;
    ports.adopt(remote);
    remember(ports.read(), token, { revision: remote.revision, files: remote.files });
  }

  function assertTransition(view: SyncView, token: number, request: number) {
    if (!sameContent(view, token) || intent !== request || ports.read().agentRunning) {
      throw new Error("The open workspace changed. Nothing was replaced; try again.");
    }
  }

  async function prepareTransition() {
    const origin = ports.read();
    const token = epoch;
    const request = ++intent;
    if (origin.agentRunning)
      throw new Error("Wait for the foreground agent to finish before switching projects.");
    if (
      !(await flush()) ||
      !sameInstance(origin, token) ||
      request !== intent ||
      !clean(ports.read())
    ) {
      throw new Error(
        "The current project is not saved. Resolve the save or conflict before switching.",
      );
    }
    return { view: ports.read(), token, request };
  }

  async function switchProject(projectId: string) {
    if (projectId === ports.read().projectId) {
      ++intent;
      return;
    }
    const { view, token, request } = await prepareTransition();
    const remote = await ports.load(projectId);
    assertTransition(view, token, request);
    if (!remote || remote.project.id !== projectId) throw new Error("Could not load that project.");
    if (!ports.confirmDeparture(projectId)) return;
    adopt(remote, token);
  }

  async function createProject(name: string): Promise<ProjectSummary> {
    const { view, token, request } = await prepareTransition();
    // Ask before creating a project if leaving would discard browser-only data.
    if (!ports.confirmDeparture("")) throw new Error("Project creation cancelled.");
    const project = await ports.create(name);
    assertTransition(view, token, request);
    const remote = await ports.load(project.id);
    assertTransition(view, token, request);
    if (!remote || remote.project.id !== project.id)
      throw new Error("Project created, but could not open it.");
    adopt(remote, token);
    return project;
  }

  async function resolveConflict(overwrite: boolean) {
    const view = ports.read();
    const token = epoch;
    const request = ++intent;
    // Never select the first project as a fallback for an unbound local copy.
    if (!view.projectId || blocked !== view.workspaceInstanceId)
      throw new Error("No current project conflict to resolve.");
    const remote = await ports.load(view.projectId);
    assertTransition(view, token, request);
    if (!remote || remote.project.id !== view.projectId)
      throw new Error("Could not load the saved copy.");
    if (!overwrite) {
      adopt(remote, token);
      return;
    }
    ports.bind(view.projectId, remote.revision, null);
    blocked = null;
    if (!(await flush()))
      throw new Error("Could not save your copy. Your local files are untouched.");
  }

  async function initialize(token: number, view: SyncView, request: number) {
    const stillCurrent = () => sameScope(view, token) && request === intent;
    try {
      const projects = await ports.list();
      if (!stillCurrent()) return;
      const now = ports.read();
      const selected = projects.find((p) => p.id === now.projectId) ?? null;
      if (now.projectId && !selected) {
        // Missing project/owner must not turn another project's local data into
        // a fresh upload or attach it to an arbitrary project.
        blocked = now.workspaceInstanceId;
        fail(
          now,
          token,
          "This saved project is no longer available. Export your local files before reopening.",
        );
        return;
      }
      if (!selected && now.syncedHash && !isDisposable(local(now), ports.demoHash)) {
        // Work from the version before projects, whose saved copy is now one. Its
        // revision proves nothing, but identical content does: that project is
        // exactly what these files were last saved as, so edits go on top of it.
        for (const project of projects.filter((p) => p.id.startsWith("prj_legacy_"))) {
          const remote = await ports.load(project.id);
          if (!stillCurrent()) return;
          if (!remote || remote.project.id !== project.id) continue;
          const files = withoutSecrets(remote.files);
          if (workspaceHash(remote.project.name, files) !== now.syncedHash) continue;
          ports.bind(project.id, remote.revision, now.syncedHash);
          remember(ports.read(), token, { revision: remote.revision, files });
          ready = true;
          if (clean(ports.read())) ports.markSynced(remote.revision, now.syncedHash);
          else await saveOnce();
          return;
        }
      }
      if (!selected && !isDisposable(local(now), ports.demoHash)) {
        if (now.revision !== null) ports.bind(null, null, null);
        ready = true;
        await saveOnce();
        return;
      }
      const target = selected ?? projects[0];
      if (!target) {
        ports.state("local");
        return;
      }
      const remote = await ports.load(target.id);
      if (!stillCurrent()) return;
      if (!remote || remote.project.id !== target.id)
        throw new Error("Could not load saved project.");
      const latest = ports.read();
      // A fresh local import/typing during lookup is never attached to another
      // project's first result. Save it as its own project instead.
      if (!latest.projectId && !isDisposable(local(latest), ports.demoHash)) {
        if (latest.revision !== null) ports.bind(null, null, null);
        ready = true;
        await saveOnce();
        return;
      }
      if (!latest.projectId) {
        // A disposable, unbound workspace can take the first saved project,
        // but may never use a legacy revision to push into it.
        if (!latest.agentRunning && ports.confirmDeparture(target.id)) adopt(remote, token);
        return;
      }
      const decision = decideSync(
        local(latest),
        {
          name: remote.project.name,
          files: remote.files,
          revision: remote.revision,
        },
        ports.demoHash,
      );
      if (decision.kind === "adopt") {
        if (latest.agentRunning || !ports.confirmDeparture(target.id)) return;
        adopt(remote, token);
      } else if (decision.kind === "push") {
        ports.bind(target.id, remote.revision, latest.syncedHash);
        ready = true;
        await saveOnce();
      } else if (decision.kind === "conflict") {
        fail(latest, token, "A different copy of this project is saved to your account.", true);
      } else {
        ports.bind(target.id, remote.revision, workspaceHash(remote.project.name, remote.files));
        const bound = ports.read();
        ports.markSynced(remote.revision, workspaceHash(remote.project.name, remote.files));
        remember(bound, token, { revision: remote.revision, files: remote.files });
      }
    } catch {
      if (stillCurrent()) {
        const current = ports.read();
        if (current.projectId) {
          blocked = current.workspaceInstanceId;
          fail(current, token, "Could not safely load the saved project. Reload to retry.");
        } else {
          ports.state("local");
        }
      }
    } finally {
      if (live(token)) {
        ready = true;
        // Only schedule a new scope or edits received while the startup read
        // was running. Do not loop immediately on an error or refusal.
        if (!sameScope(view, token) || request !== intent) schedule();
      }
    }
  }

  function halt() {
    detachedFlushAllowed = false;
    active = false;
    ready = false;
    ++epoch;
    ++intent;
    baseline = null;
    blocked = null;
    clearTimer();
    unsubscribe?.();
    unsubscribe = null;
  }

  function start(): () => void {
    halt();
    active = true;
    const token = epoch;
    unsubscribe = ports.subscribe((view, previous) => {
      if (
        view.workspaceInstanceId !== previous.workspaceInstanceId ||
        view.projectId !== previous.projectId
      ) {
        baseline = null;
        clearTimer();
        if (view.workspaceInstanceId !== previous.workspaceInstanceId) blocked = null;
        // A first-save bind deliberately changes the ID, not the instance.
        if (view.workspaceInstanceId !== previous.workspaceInstanceId) schedule();
      }
      if (view.files !== previous.files || view.name !== previous.name) schedule();
    });
    void initialize(token, ports.read(), intent);
    return () => {
      if (live(token)) {
        const previousBlock = blocked;
        halt();
        blocked = previousBlock;
        detachedFlushAllowed = true;
      }
    };
  }

  /** Explicit sign-out may flush the last editor after a normal route unmount.
   * Never revive an explicitly halted (e.g. deleted account) lifecycle. */
  async function flushForSignOut() {
    if (active) return flush();
    if (!detachedFlushAllowed) return false;
    active = true;
    const token = epoch;
    try {
      return await flush();
    } finally {
      if (live(token)) halt();
    }
  }

  return {
    start,
    halt,
    flush,
    flushForSignOut,
    savedBaseline,
    switchProject,
    createProject,
    resolveConflict,
  };
}
