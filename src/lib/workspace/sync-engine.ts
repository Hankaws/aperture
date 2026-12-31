import { isSignedOut } from "../ask-server.ts";
import { PROJECT_GONE, TOO_MANY_PROJECTS } from "../projects/limits.ts";
import type {
  ProjectSummary,
  ProjectWorkspace,
  ProjectWorkspaceSaveResult,
} from "../projects/types.ts";
import { isOverLimit } from "../security/rate-limit.ts";
import {
  checkSyncLimits,
  decideSync,
  isDisposable,
  isSentSave,
  sentSave,
  withoutSecrets,
  withSentSave,
  workspaceHash,
  type LocalSnapshot,
  type SentSave,
  type SyncState,
} from "./sync.ts";

export type SyncView = LocalSnapshot & {
  workspaceInstanceId: string;
  projectId: string | null;
  sentSaves?: readonly SentSave[];
  /** What the status bar says about the saved copy. */
  syncState?: SyncState;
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
  sent: (saves: SentSave[]) => void;
  state: (state: SyncState) => void;
  adopt: (remote: ProjectWorkspace) => void;
  confirmDeparture: (targetId: string) => boolean;
  /** The same for files that nothing can save any more, because their project is gone. */
  confirmLoss: () => boolean;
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
  longestMs?: number;
  /** What waits was done in another tab of this browser, which saves it itself while it is open. */
  elsewhere?: () => boolean;
  retryMs?: readonly number[];
  /** One tab of this browser after another, each knowing what the ones before it did. */
  inTurn?: (workspaceInstanceId: string, work: () => Promise<boolean>) => Promise<boolean>;
};

/** Pauses before a save without an answer is tried again; the last one repeats. */
const RETRY_MS = [5_000, 15_000, 45_000, 120_000];

const GONE =
  "This project is not in your account any more. Download its files if you want to keep them, then open another one.";

/** Why the server would not make a project; null when its answer never came, and it may have. */
export function whyNotCreated(error: unknown): string | null {
  const said = error instanceof Error ? error.message : "";
  return said === TOO_MANY_PROJECTS || isOverLimit(said) ? said : null;
}

const SIGNED_OUT = "You are signed out. Sign in to save this project.";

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
  // Whether the editor was open on this page, or something stopped its saves for good.
  let used = false;
  let intent = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Since when an edit waits for a pause in the typing.
  let waiting: number | null = null;
  let unsubscribe: (() => void) | null = null;
  let blocked: string | null = null;
  // A blocked workspace whose project the account does not have: the person can only leave it.
  let gone: string | null = null;
  const flights = new Map<string, Promise<boolean>>();
  // Saves in a row without an answer. One outage gets one message, however often it is tried.
  let misses = 0;
  let refusal = "";
  // Who is signed in. "nobody" is a visitor without an account: the project is in this browser
  // only, and an edit does not try to save it. After a session that ended it is still "someone",
  // whose work is not saved.
  let account: "unknown" | "someone" | "nobody" = "unknown";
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
  const flightOf = (view: Scope, token: number) => `${token}:${view.workspaceInstanceId}`;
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
    timer = waiting = null;
  }

  /** Saves after a pause in the typing. Whoever makes none is saved in between, too. */
  function schedule() {
    const since = waiting;
    clearTimer();
    const view = ports.read();
    const token = epoch;
    if (!active || !ready || account === "nobody") return;
    if (blocked === view.workspaceInstanceId) return;
    if (clean(view)) {
      // Taken back before it was sent: the account has this again.
      if (since !== null && view.syncState === "saving" && !flights.has(flightOf(view, token)))
        ports.state("saved");
      return;
    }
    if (view.syncState === "saved") ports.state("saving");
    const now = Date.now();
    waiting = since ?? now;
    const longest = waiting + (ports.longestMs ?? 20_000) - now;
    // That tab goes first. Should it close before it has, this one still saves.
    const pause = (ports.debounceMs ?? 2_500) * (ports.elsewhere?.() ? 4 : 1);
    timer = setTimeout(
      () => {
        timer = waiting = null;
        if (sameScope(view, token)) void saveOnce();
      },
      Math.max(0, Math.min(pause, longest)),
    );
  }

  function fail(view: SyncView, token: number, message?: string, conflict = false) {
    if (!sameScope(view, token)) return;
    baseline = null;
    if (conflict) blocked = view.workspaceInstanceId;
    ports.state(conflict ? "conflict" : "error");
    if (!message) return;
    refusal = message;
    ports.notify(message, "Your local files are untouched.");
  }

  /** The account has no such project: it was deleted elsewhere, or belongs to someone else. */
  function lose(view: SyncView, token: number) {
    if (!sameScope(view, token)) return;
    blocked = gone = view.workspaceInstanceId;
    fail(view, token, GONE);
  }

  /** The page heard that somebody is signed in: what a visitor has open starts again, to be saved. */
  function signedIn() {
    const visited = active && account === "nobody";
    account = "someone";
    if (!visited) return;
    blocked = gone = null;
    ready = false;
    void initialize(epoch, ports.read(), intent);
  }

  /** Tries a save that got no answer again, after a pause that grows. */
  function retryLater(view: Scope, token: number) {
    // Without an ID the lost answer may have created the project: trying again by itself could
    // make a second one. The next edit, going online or the person's click still tries.
    if (!view.projectId || !sameScope(view, token)) return;
    const pauses = ports.retryMs ?? RETRY_MS;
    clearTimer();
    timer = setTimeout(
      () => {
        timer = null;
        if (sameScope(view, token)) void saveOnce();
      },
      pauses[Math.min(misses, pauses.length) - 1],
    );
  }

  /** Tries a failed save again now: the browser is back online, or (`asked`) the person clicked. */
  async function retry(asked = false): Promise<void> {
    if (!active || !ready) return;
    if (blocked === ports.read().workspaceInstanceId) {
      if (asked && refusal) ports.notify(refusal, "Your local files are untouched.");
      return;
    }
    // Being online starts nothing: a visitor without an account has no save to repeat.
    if (!asked && !misses) return;
    if (asked) misses = 0;
    clearTimer();
    await saveOnce();
  }

  /** Ctrl/⌘+S: what waits goes out now. False when the account does not have it after that. */
  async function saveNow(): Promise<boolean> {
    // Nobody is signed in, or the project is still being read: it is kept in this browser.
    if (!active || !ready || account === "nobody") return true;
    if (blocked === ports.read().workspaceInstanceId) {
      await retry(true);
      return false;
    }
    misses = 0;
    return flush();
  }

  /**
   * Notes the save before it goes out, in what the browser keeps: its answer can get lost with the
   * connection, or with the page. One the server refused is no longer noted. One it took may stay:
   * the next version is then no other's. A browser can also send a save twice, and only the
   * refusal of the second comes back: the saved copy then shows that the first one was taken.
   */
  async function send(data: Parameters<Ports["save"]>[0]) {
    const before = ports.read().sentSaves ?? [];
    ports.sent(withSentSave(before, sentSave(data.projectId, data.baseRevision, data.files)));
    const answer = await ports.save(data);
    misses = 0;
    account = "someone";
    const taken =
      "conflict" in answer && isOwnSave(data.projectId, data.baseRevision, answer.workspace);
    if (!answer.ok && !taken) ports.sent([...before]);
    return answer;
  }
  const isOwnSave = (projectId: string, baseRevision: number | null, saved: ProjectWorkspace) =>
    isSentSave(ports.read().sentSaves ?? [], projectId, baseRevision, saved);

  /**
   * The first save makes the project in the account. Two tabs with the same new project would make
   * two, and from then on be two projects: so they take turns, and the second goes on with the first's.
   */
  function firstSave(view: SyncView, token: number): Promise<boolean> {
    const work = async () => {
      if (!live(token)) return false;
      const now = ports.read();
      if (!sameInstance(view, token)) return write(view, token);
      if (!now.projectId || now.revision === null || now.syncedHash === null || !clean(now))
        return write(now, token);
      ports.markSynced(now.revision, now.syncedHash);
      return true;
    };
    return ports.inTurn ? ports.inTurn(view.workspaceInstanceId, work) : write(view, token);
  }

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
        if (!("conflict" in result) && result.error === PROJECT_GONE) lose(scope, token);
        else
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
    } catch (error) {
      if (live(token) && !scope.projectId && account !== "someone" && isSignedOut(error)) {
        account = "nobody";
        ports.state("local");
        return false;
      }
      const why = scope.projectId ? null : whyNotCreated(error);
      if (why) {
        fail(scope, token, why);
        return false;
      }
      misses += 1;
      const message = isSignedOut(error) ? SIGNED_OUT : "Could not save this project.";
      fail(scope, token, misses === 1 ? message : undefined);
      retryLater(scope, token);
      return false;
    }
  }

  function saveOnce(): Promise<boolean> {
    const view = ports.read();
    const token = epoch;
    if (!active || blocked === view.workspaceInstanceId) return Promise.resolve(false);
    const key = flightOf(view, token);
    const existing = flights.get(key);
    if (existing) return existing;
    if (clean(view)) return Promise.resolve(true);
    const limit = checkSyncLimits(withoutSecrets(view.files));
    if (limit) {
      fail(view, token, limit.error);
      return Promise.resolve(false);
    }
    ports.state("saving");
    const operation = (view.projectId ? write : firstSave)(view, token).finally(() => {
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
      const flight = flights.get(flightOf(view, token));
      if (!flight && clean(ports.read())) return true;
      if (!(await (flight ?? saveOnce()))) return false;
    }
    return sameInstance(view, token) && clean(ports.read());
  }

  function adopt(remote: ProjectWorkspace, token: number) {
    clearTimer();
    blocked = gone = null;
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
    const lost = gone === origin.workspaceInstanceId;
    if (
      !lost &&
      (!(await flush()) ||
        !sameInstance(origin, token) ||
        request !== intent ||
        !clean(ports.read()))
    ) {
      throw new Error(
        "The current project is not saved. Resolve the save or conflict before switching.",
      );
    }
    /** Asks before what is only in this browser is left behind. */
    const mayLeave = (targetId: string) =>
      lost ? ports.confirmLoss() : ports.confirmDeparture(targetId);
    return { view: ports.read(), token, request, mayLeave };
  }

  async function switchProject(projectId: string) {
    if (projectId === ports.read().projectId) {
      ++intent;
      return;
    }
    const { view, token, request, mayLeave } = await prepareTransition();
    const remote = await ports.load(projectId);
    assertTransition(view, token, request);
    if (!remote || remote.project.id !== projectId) throw new Error("Could not load that project.");
    if (!mayLeave(projectId)) return;
    adopt(remote, token);
  }

  async function createProject(name: string): Promise<ProjectSummary> {
    const { view, token, request, mayLeave } = await prepareTransition();
    // Ask before creating a project if leaving would discard browser-only data.
    if (!mayLeave("")) throw new Error("Project creation cancelled.");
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
      if (live(token)) account = "someone";
      if (!stillCurrent()) return;
      const now = ports.read();
      const selected = projects.find((p) => p.id === now.projectId) ?? null;
      if (now.projectId && !selected) {
        // Missing project/owner must not turn another project's local data into
        // a fresh upload or attach it to an arbitrary project.
        lose(now, token);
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
      } else if (decision.kind === "conflict" && isOwnSave(target.id, latest.revision, remote)) {
        // The page went away before this save was answered. Go on from it.
        const saved = workspaceHash(remote.project.name, remote.files);
        ports.bind(target.id, remote.revision, saved);
        remember(ports.read(), token, { revision: remote.revision, files: remote.files });
        ready = true;
        if (clean(ports.read())) ports.markSynced(remote.revision, saved);
        else await saveOnce();
      } else if (decision.kind === "conflict") {
        fail(latest, token, "A different copy of this project is saved to your account.", true);
      } else {
        ports.bind(target.id, remote.revision, workspaceHash(remote.project.name, remote.files));
        const bound = ports.read();
        ports.markSynced(remote.revision, workspaceHash(remote.project.name, remote.files));
        remember(bound, token, { revision: remote.revision, files: remote.files });
      }
    } catch (error) {
      const visitor = live(token) && account === "unknown" && isSignedOut(error);
      if (visitor) account = "nobody";
      // Whatever a visitor has opened by now is only in this browser too.
      if (visitor || stillCurrent()) {
        const current = ports.read();
        if (current.projectId) {
          blocked = current.workspaceInstanceId;
          fail(
            current,
            token,
            isSignedOut(error)
              ? SIGNED_OUT
              : "Could not safely load the saved project. Reload to retry.",
          );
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
    used = true;
    detachedFlushAllowed = false;
    active = false;
    ready = false;
    ++epoch;
    ++intent;
    baseline = null;
    blocked = gone = null;
    account = "unknown";
    misses = 0;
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
        if (view.workspaceInstanceId !== previous.workspaceInstanceId) {
          schedule();
          // What was just opened has no state yet, and nothing will be saved that gives it one.
          if (account === "nobody") ports.state("local");
        }
      }
      if (view.files !== previous.files || view.name !== previous.name) schedule();
    });
    void initialize(token, ports.read(), intent);
    return () => {
      if (live(token)) {
        const previous = { blocked, gone };
        halt();
        ({ blocked, gone } = previous);
        detachedFlushAllowed = true;
      }
    };
  }

  /** Explicit sign-out may flush the last editor after a normal route unmount, and on a page that
   * never opened it, a project the account has: its revision holds back a save over a newer one.
   * Never revive an explicitly halted (e.g. deleted account) lifecycle.
   * False when some of the project is only in this browser. */
  async function flushForSignOut(): Promise<boolean> {
    const kept = () => gone !== ports.read().workspaceInstanceId && clean(ports.read());
    if (active) {
      await flush();
      return kept();
    }
    if (!detachedFlushAllowed && (used || !ports.read().projectId)) return kept();
    active = true;
    const token = epoch;
    try {
      await flush();
      return kept();
    } finally {
      if (live(token)) halt();
    }
  }

  return {
    start,
    halt,
    flush,
    saveNow,
    retry,
    signedIn,
    flushForSignOut,
    savedBaseline,
    switchProject,
    createProject,
    resolveConflict,
  };
}
