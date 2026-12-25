import assert from "node:assert/strict";
import test from "node:test";
import { NO_SPACE, PROJECT_GONE, TOO_MANY_PROJECTS } from "../projects/limits.ts";
import type {
  ProjectSummary,
  ProjectWorkspace,
  ProjectWorkspaceSaveResult,
} from "../projects/types.ts";
import { createWorkspaceSync, type SyncView } from "./sync-engine.ts";
import { readSentSaves, workspaceHash, type SyncState } from "./sync.ts";

const summary = (id: string): ProjectSummary => ({
  id,
  name: "same name",
  createdAt: "",
  updatedAt: "",
});
const remote = (
  id: string,
  revision = 1,
  files: Record<string, string> = { "app.ts": id },
): ProjectWorkspace => ({
  project: summary(id),
  revision,
  files,
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const ok = (revision: number): ProjectWorkspaceSaveResult => ({ ok: true, revision });
function savedView(id: string, instance = id): SyncView {
  const r = remote(id);
  return {
    workspaceInstanceId: instance,
    projectId: id,
    name: r.project.name,
    files: r.files,
    revision: r.revision,
    syncedHash: workspaceHash(r.project.name, r.files),
    agentRunning: false,
  };
}
function localView(
  instance: string,
  files: Record<string, string> = { "app.ts": instance },
): SyncView {
  return { ...savedView("", instance), files, projectId: null, revision: null, syncedHash: null };
}
type Ports = Parameters<typeof createWorkspaceSync>[0];
function fixture(initial: SyncView, overrides: Partial<Ports> = {}) {
  let view = initial;
  let state: SyncState = "idle";
  let counter = 0;
  const listeners = new Set<(next: SyncView, prev: SyncView) => void>();
  const writes: Parameters<Ports["save"]>[0][] = [];
  const loads: string[] = [];
  const creates: string[] = [];
  const notices: string[] = [];
  function change(patch: Partial<SyncView>) {
    const before = view;
    view = { ...view, ...patch };
    for (const cb of listeners) cb(view, before);
  }
  const engine = createWorkspaceSync({
    read: () => view,
    subscribe(cb) {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    bind(projectId, revision, syncedHash) {
      change({ projectId, revision, syncedHash });
    },
    markSynced(revision, syncedHash) {
      state = "saved";
      change({ revision, syncedHash });
    },
    sent(sentSaves) {
      change({ sentSaves });
    },
    state(next) {
      state = next;
    },
    adopt(r) {
      state = "saved";
      change({
        ...savedView(r.project.id, "opened-" + ++counter),
        name: r.project.name,
        files: r.files,
        revision: r.revision,
        syncedHash: workspaceHash(r.project.name, r.files),
      });
    },
    confirmDeparture: overrides.confirmDeparture ?? (() => true),
    confirmLoss: overrides.confirmLoss ?? (() => true),
    list: overrides.list ?? (async () => [summary("a"), summary("b"), summary("c")]),
    create: async (name) => {
      creates.push(name);
      return overrides.create ? overrides.create(name) : summary("created-" + creates.length);
    },
    load: async (id) => {
      loads.push(id);
      return overrides.load ? overrides.load(id) : remote(id);
    },
    save: async (request) => {
      writes.push(request);
      return overrides.save ? overrides.save(request) : ok(request.baseRevision + 1);
    },
    notify: (message) => notices.push(message),
    demoHash: workspaceHash("same name", { "demo.ts": "demo" }),
    debounceMs: 60_000,
    retryMs: overrides.retryMs,
  });
  return { engine, change, read: () => view, state: () => state, writes, loads, creates, notices };
}

test("a late first create response saves the captured project, never binds the imported same-name workspace", async () => {
  const creation = deferred<ProjectSummary>();
  const f = fixture(localView("first"), { create: () => creation.promise });
  const stop = f.engine.start();
  try {
    await tick();
    assert.equal(f.creates.length, 1);
    f.change(localView("second"));
    creation.resolve(summary("old-project"));
    await tick();
    assert.deepEqual(f.writes, [
      { projectId: "old-project", files: { "app.ts": "first" }, baseRevision: 1 },
    ]);
    assert.equal(f.read().projectId, null);
    assert.equal(f.read().workspaceInstanceId, "second");
    assert.equal(f.read().revision, null);
    assert.equal(f.engine.savedBaseline(), null);
  } finally {
    stop();
  }
});

test("a first save flush catches later edits with the newly assigned revision, excluding secrets", async () => {
  const pending = deferred<ProjectWorkspaceSaveResult>();
  let n = 0;
  const f = fixture(localView("draft"), {
    save: (data) => (++n === 1 ? pending.promise : Promise.resolve(ok(data.baseRevision + 1))),
  });
  const stop = f.engine.start();
  try {
    await tick();
    assert.equal(f.read().projectId, "created-1");
    f.change({ files: { "app.ts": "edited", ".env": "private" } });
    const flushing = f.engine.flush();
    pending.resolve(ok(2));
    assert.equal(await flushing, true);
    assert.deepEqual(
      f.writes.map((w) => ({ ...w })),
      [
        { projectId: "created-1", files: { "app.ts": "draft" }, baseRevision: 1 },
        { projectId: "created-1", files: { "app.ts": "edited" }, baseRevision: 2 },
      ],
    );
    assert.equal(f.read().revision, 3);
    assert.deepEqual(f.engine.savedBaseline(), { revision: 3, files: { "app.ts": "edited" } });
    assert.equal(f.creates.length, 1);
  } finally {
    stop();
  }
});

test("a delayed save conflict cannot poison a different workspace or a reopened instance of the same project", async () => {
  for (const id of ["a", "b"]) {
    const pending = deferred<ProjectWorkspaceSaveResult>();
    const f = fixture(savedView("a"), { save: () => pending.promise });
    const stop = f.engine.start();
    try {
      await tick();
      f.change({ files: { "app.ts": "new-a" } });
      const flushing = f.engine.flush();
      f.change(savedView(id, "reopened-" + id));
      pending.resolve({ ok: false, conflict: true, workspace: remote("a", 8) });
      assert.equal(await flushing, false);
      assert.equal(f.read().revision, 1);
      assert.equal(f.read().projectId, id);
      assert.notEqual(f.state(), "conflict");
      assert.equal(f.engine.savedBaseline(), null);
      assert.equal(f.notices.length, 0);
    } finally {
      stop();
    }
  }
});

test("startup load cannot adopt an older workspace after import or typing into the starter", async () => {
  for (const replace of [false, true]) {
    const pending = deferred<ProjectWorkspace | null>();
    const f = fixture(localView("demo", { "demo.ts": "demo" }), { load: () => pending.promise });
    const stop = f.engine.start();
    try {
      await tick();
      if (replace) f.change(localView("imported"));
      else f.change({ files: { "app.ts": "typed" } });
      pending.resolve(remote("a"));
      await tick();
      assert.notEqual(f.read().projectId, "a");
      assert.equal(await f.engine.flush(), true);
      assert.equal(f.writes.at(-1)?.projectId, "created-1");
      assert.deepEqual(f.writes.at(-1)?.files, { "app.ts": replace ? "imported" : "typed" });
    } finally {
      stop();
    }
  }
});

test("a failed outgoing save blocks project switching instead of discarding the local copy", async () => {
  for (const failure of [
    { ok: false, error: "network unavailable" } as const,
    { ok: false, conflict: true, workspace: remote("a", 3) } as const,
  ]) {
    const f = fixture(savedView("a"), { save: async () => failure });
    const stop = f.engine.start();
    try {
      await tick();
      f.change({ files: { "app.ts": "unsaved" } });
      await assert.rejects(f.engine.switchProject("b"), /not saved/);
      assert.equal(f.read().projectId, "a");
      assert.deepEqual(f.read().files, { "app.ts": "unsaved" });
      assert.deepEqual(f.loads, ["a"]);
      assert.equal(f.writes.length, 1);
    } finally {
      stop();
    }
  }
});

test("edits during a destination load prevent adoption, even if both projects have the same name", async () => {
  const pending = deferred<ProjectWorkspace | null>();
  const f = fixture(savedView("a"), {
    load: (id) => (id === "a" ? Promise.resolve(remote(id)) : pending.promise),
  });
  const stop = f.engine.start();
  try {
    await tick();
    const switching = f.engine.switchProject("b");
    await tick();
    f.change({ files: { "app.ts": "do not lose" } });
    pending.resolve(remote("b"));
    await assert.rejects(switching, /workspace changed/);
    assert.equal(f.read().projectId, "a");
    assert.deepEqual(f.read().files, { "app.ts": "do not lose" });
  } finally {
    stop();
  }
});

test("out-of-order project loads honor the latest transition, and old baselines never leak", async () => {
  const slow = deferred<ProjectWorkspace | null>();
  const f = fixture(savedView("a"), {
    load: (id) => (id === "b" ? slow.promise : Promise.resolve(remote(id))),
  });
  const stop = f.engine.start();
  try {
    await tick();
    const first = f.engine.switchProject("b");
    await tick();
    await f.engine.switchProject("c");
    slow.resolve(remote("b"));
    await assert.rejects(first, /workspace changed/);
    assert.equal(f.read().projectId, "c");
    assert.deepEqual(f.engine.savedBaseline()?.files, { "app.ts": "c" });
  } finally {
    stop();
  }
});

test("stopping the lifecycle prevents late creates from scheduling another authenticated write", async () => {
  const pending = deferred<ProjectSummary>();
  const f = fixture(localView("old"), { create: () => pending.promise });
  const stop = f.engine.start();
  await tick();
  stop();
  pending.resolve(summary("old-created"));
  await tick();
  assert.equal(f.writes.length, 0);
  assert.equal(f.read().projectId, null);
  assert.equal(await f.engine.flush(), false);
});

test("conflict resolution uses only the exact current project and rejects stale loads", async () => {
  const pending = deferred<ProjectWorkspace | null>();
  let reads = 0;
  const f = fixture(savedView("a"), {
    load: (id) => (++reads === 1 ? Promise.resolve(remote(id)) : pending.promise),
    save: async () => ({ ok: false, conflict: true, workspace: remote("a", 2) }),
  });
  const stop = f.engine.start();
  try {
    await tick();
    f.change({ files: { "app.ts": "mine" } });
    assert.equal(await f.engine.flush(), false);
    assert.equal(f.state(), "conflict");
    const resolution = f.engine.resolveConflict(true);
    await tick();
    f.change(localView("new-local"));
    pending.resolve(remote("a", 3));
    await assert.rejects(resolution, /workspace changed/);
    await assert.rejects(f.engine.resolveConflict(true), /No current/);
    assert.equal(f.read().projectId, null);
    assert.equal(f.writes.length, 1);
    assert.deepEqual(f.loads, ["a", "a"]);
  } finally {
    stop();
  }
});

test("deleting all files from an assigned project is saved; missing project IDs never fall back", async () => {
  const f = fixture(savedView("a"));
  const stop = f.engine.start();
  try {
    await tick();
    f.change({ files: {} });
    assert.equal(await f.engine.flush(), true);
    assert.deepEqual(f.writes, [{ projectId: "a", files: {}, baseRevision: 1 }]);
  } finally {
    stop();
  }

  const missing = fixture(savedView("missing"));
  const stopMissing = missing.engine.start();
  try {
    await tick();
    assert.equal(await missing.engine.flush(), false);
    assert.equal(missing.state(), "error");
    assert.equal(missing.read().projectId, "missing");
    assert.equal(missing.writes.length, 0);
    assert.equal(missing.creates.length, 0);
    assert.equal(missing.loads.length, 0);
  } finally {
    stopMissing();
  }
});

test("foreground work and declined local-data confirmation block switching", async () => {
  const f = fixture(savedView("a"), { confirmDeparture: () => false });
  const stop = f.engine.start();
  try {
    await tick();
    f.change({ agentRunning: true });
    await assert.rejects(f.engine.switchProject("b"), /foreground agent/);
    f.change({ agentRunning: false });
    await f.engine.switchProject("b");
    assert.equal(f.read().projectId, "a");
  } finally {
    stop();
  }
});

test("successful stale save never marks the new workspace synced", async () => {
  const pending = deferred<ProjectWorkspaceSaveResult>();
  const f = fixture(savedView("a"), { save: () => pending.promise });
  const stop = f.engine.start();
  try {
    await tick();
    f.change({ files: { "app.ts": "save A" } });
    const flushing = f.engine.flush();
    f.change(localView("new B"));
    pending.resolve(ok(99));
    assert.equal(await flushing, false);
    assert.equal(f.read().revision, null);
    assert.equal(f.read().syncedHash, null);
    assert.equal(f.engine.savedBaseline(), null);
  } finally {
    stop();
  }
});

test("keep mine uses the exact conflict revision and verifies the retry", async () => {
  let reads = 0;
  let saves = 0;
  const f = fixture(savedView("a"), {
    load: async (id) => remote(id, ++reads === 1 ? 1 : 7),
    save: async (request) =>
      ++saves === 1
        ? { ok: false, conflict: true, workspace: remote("a", 7) }
        : ok(request.baseRevision + 1),
  });
  const stop = f.engine.start();
  try {
    await tick();
    f.change({ files: { "app.ts": "mine" } });
    assert.equal(await f.engine.flush(), false);
    await f.engine.resolveConflict(true);
    assert.equal(f.read().revision, 8);
    assert.deepEqual(
      f.writes.map((w) => [w.projectId, w.baseRevision]),
      [
        ["a", 1],
        ["a", 7],
      ],
    );
    assert.equal(f.state(), "saved");
  } finally {
    stop();
  }
});

test("explicit sign-out can flush an unmounted editor, but not an explicitly halted one", async () => {
  const f = fixture(savedView("a"));
  const stop = f.engine.start();
  await tick();
  f.change({ files: { "app.ts": "pending" } });
  stop();
  assert.equal(await f.engine.flushForSignOut(), true);
  assert.equal(f.writes.length, 1);
  const stopAgain = f.engine.start();
  await tick();
  f.change({ files: { "app.ts": "do not upload after halt" } });
  f.engine.halt();
  assert.equal(await f.engine.flushForSignOut(), false);
  assert.equal(f.writes.length, 1);
  stopAgain();
});

test("signing out on a page that never opened the editor saves a project of the account first", async () => {
  const edited = { ...savedView("a"), files: { "app.ts": "edited, then the tab was closed" } };
  const f = fixture(edited);
  assert.equal(await f.engine.flushForSignOut(), true);
  assert.deepEqual(
    f.writes.map((write) => [write.projectId, write.baseRevision, write.files]),
    [["a", 1, edited.files]],
  );
  // Whose a project without an ID is, only the editor finds out: it stays here, and is said to.
  const local = fixture(localView("import"));
  assert.equal(await local.engine.flushForSignOut(), false);
  assert.deepEqual([local.creates, local.writes], [[], []]);
});

test("signing out knows what the account does not have", async () => {
  // Nothing to lose: the sample project, or one that is saved.
  assert.equal(
    await fixture(localView("demo", { "demo.ts": "demo" })).engine.flushForSignOut(),
    true,
  );
  assert.equal(await fixture(savedView("a")).engine.flushForSignOut(), true);

  const other = fixture(
    { ...savedView("a"), files: { "app.ts": "edited" } },
    { save: async () => ({ ok: false, conflict: true, workspace: remote("a", 2) }) },
  );
  assert.equal(await other.engine.flushForSignOut(), false, "saved from another device meanwhile");

  // Its files are as they were last saved, but the project was deleted: in the editor and after it.
  const f = fixture(savedView("gone"), { list: async () => [summary("other")] });
  const stop = f.engine.start();
  await tick();
  assert.equal(await f.engine.flushForSignOut(), false);
  stop();
  assert.equal(await f.engine.flushForSignOut(), false);
  assert.deepEqual(f.writes, []);
});

test("failed startup read of a bound project blocks writes, even during off-route sign-out", async () => {
  const f = fixture(savedView("a"), {
    load: async () => {
      throw new Error("unreadable ciphertext");
    },
  });
  const stop = f.engine.start();
  await tick();
  f.change({ files: { "app.ts": "local changes" } });
  assert.equal(await f.engine.flush(), false);
  assert.equal(f.state(), "error");
  stop();
  assert.equal(await f.engine.flushForSignOut(), false);
  assert.equal(f.writes.length, 0);
  assert.deepEqual(f.read().files, { "app.ts": "local changes" });
});

/** What a browser holds from the version before projects: a revision, but no project. */
function releasedView(files = { "app.ts": "saved" }, saved = files): SyncView {
  return {
    ...localView("released", files),
    revision: 7,
    syncedHash: workspaceHash("same name", saved),
  };
}

test("a browser from before projects reopens its own saved project instead of uploading a copy", async () => {
  const f = fixture(releasedView(), {
    list: async () => [summary("newer"), summary("prj_legacy_1")],
    load: async (id) => remote(id, 9, { "app.ts": id === "newer" ? "other" : "saved" }),
  });
  const stop = f.engine.start();
  await tick();
  assert.equal(f.read().projectId, "prj_legacy_1");
  assert.equal(f.read().revision, 9);
  assert.equal(f.state(), "saved");
  assert.deepEqual([f.creates, f.writes], [[], []]);
  stop();
});

test("its unsaved edits go on top only when the project is exactly what they started from", async () => {
  for (const [saved, expected] of [
    ["saved", { creates: 0, projectId: "prj_legacy_1", baseRevision: 9 }],
    ["changed elsewhere", { creates: 1, projectId: "created-1", baseRevision: 1 }],
  ] as const) {
    const f = fixture(releasedView({ "app.ts": "edited" }, { "app.ts": "saved" }), {
      list: async () => [summary("prj_legacy_1")],
      load: async (id) => remote(id, 9, { "app.ts": saved }),
    });
    const stop = f.engine.start();
    await tick();
    assert.equal(f.creates.length, expected.creates);
    assert.deepEqual(f.writes, [
      {
        projectId: expected.projectId,
        files: { "app.ts": "edited" },
        baseRevision: expected.baseRevision,
      },
    ]);
    stop();
  }
});

test("typing while that project is being looked up is kept and saved on top of it", async () => {
  const lookup = deferred<ProjectWorkspace>();
  const f = fixture(releasedView(), {
    list: async () => [summary("prj_legacy_1")],
    load: () => lookup.promise,
  });
  const stop = f.engine.start();
  await tick();
  f.change({ files: { "app.ts": "typed" } });
  lookup.resolve(remote("prj_legacy_1", 9, { "app.ts": "saved" }));
  await tick();
  assert.deepEqual(f.writes, [
    { projectId: "prj_legacy_1", files: { "app.ts": "typed" }, baseRevision: 9 },
  ]);
  assert.equal(f.creates.length, 0);
  stop();
});

/** An account's saved copy that answers like the server, but can lose a reply after saving. */
function flakyServer(id: string) {
  const server = { revision: 1, files: { "app.ts": id } as Record<string, string>, lose: 0 };
  const save: Ports["save"] = async (data) => {
    if (data.baseRevision !== server.revision)
      return {
        ok: false,
        conflict: true,
        // The database keeps an object's keys in its own order.
        workspace: remote(
          id,
          server.revision,
          Object.fromEntries(Object.entries(server.files).reverse()),
        ),
      };
    server.files = data.files;
    server.revision += 1;
    if (server.lose > 0) {
      server.lose -= 1;
      throw new Error("Failed to fetch");
    }
    return ok(server.revision);
  };
  return { server, save };
}

test("a save whose reply was lost is not taken for another device's", async (t) => {
  const { server, save } = flakyServer("a");
  const f = fixture(savedView("a"), { save });
  t.after(f.engine.start());
  await tick();
  server.lose = 1;
  f.change({ files: { "app.ts": "one", "b.ts": "b" } });
  assert.equal(await f.engine.flush(), false);
  assert.equal(f.state(), "error");
  // What is typed after that goes on top of the save that did arrive.
  f.change({ files: { "app.ts": "two", "b.ts": "b" } });
  assert.equal(await f.engine.flush(), true);
  assert.equal(f.state(), "saved");
  assert.deepEqual(server.files, { "app.ts": "two", "b.ts": "b" });
  assert.equal(f.read().revision, 3);
  assert.deepEqual(f.notices, ["Could not save this project."]);
});

test("the save that arrived is recognised after a later one that did not", async (t) => {
  const { server, save } = flakyServer("a");
  let offline = false;
  const f = fixture(savedView("a"), {
    save: async (data) => {
      if (offline) throw new Error("Failed to fetch");
      return save(data);
    },
  });
  t.after(f.engine.start());
  await tick();
  server.lose = 1;
  f.change({ files: { "app.ts": "one" } });
  assert.equal(await f.engine.flush(), false);
  offline = true;
  f.change({ files: { "app.ts": "two" } });
  assert.equal(await f.engine.flush(), false);
  offline = false;
  f.change({ files: { "app.ts": "three" } });
  assert.equal(await f.engine.flush(), true);
  assert.deepEqual(server.files, { "app.ts": "three" });
});

test("another device's save after a lost reply is still a conflict", async (t) => {
  for (const theirs of [
    { revision: 2, files: { "app.ts": "theirs" } },
    // Ours arrived, then theirs, which happens to undo it.
    { revision: 3, files: { "app.ts": "one" } },
  ]) {
    const { server, save } = flakyServer("a");
    const f = fixture(savedView("a"), { save });
    t.after(f.engine.start());
    await tick();
    server.lose = 1;
    f.change({ files: { "app.ts": "one" } });
    assert.equal(await f.engine.flush(), false);
    Object.assign(server, theirs);
    f.change({ files: { "app.ts": "two" } });
    assert.equal(await f.engine.flush(), false);
    assert.equal(f.state(), "conflict");
    assert.deepEqual(server.files, theirs.files);
  }
});

test("a refused save is not remembered as one that may have arrived", async (t) => {
  const { server, save } = flakyServer("a");
  let refuse = true;
  const f = fixture(savedView("a"), {
    save: async (data) => (refuse ? { ok: false, error: "Too many saves" } : save(data)),
  });
  t.after(f.engine.start());
  await tick();
  f.change({ files: { "app.ts": "one" } });
  assert.equal(await f.engine.flush(), false);
  refuse = false;
  // Another device saved the same text.
  Object.assign(server, { revision: 2, files: { "app.ts": "one" } });
  f.change({ files: { "app.ts": "two" } });
  assert.equal(await f.engine.flush(), false);
  assert.equal(f.state(), "conflict");
});

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const offline = async (): Promise<never> => {
  throw new Error("Failed to fetch");
};

test("a save without an answer is tried again by itself, with one message for the whole outage", async (t) => {
  let down = true;
  const f = fixture(savedView("a"), {
    retryMs: [1],
    save: async (data) => (down ? offline() : ok(data.baseRevision + 1)),
  });
  t.after(f.engine.start());
  await tick();
  f.change({ files: { "app.ts": "mine" } });
  assert.equal(await f.engine.flush(), false);
  while (f.writes.length < 4) await pause(1);
  assert.deepEqual(f.notices, ["Could not save this project."]);
  down = false;
  while (f.state() !== "saved") await pause(1);
  assert.deepEqual(f.writes.at(-1)?.files, { "app.ts": "mine" });
  // Saved: nothing is left to try.
  const sent = f.writes.length;
  await pause(20);
  assert.equal(f.writes.length, sent);
  // The next outage is a new one, with its own message.
  down = true;
  f.change({ files: { "app.ts": "more" } });
  assert.equal(await f.engine.flush(), false);
  assert.equal(f.notices.length, 2);
});

test("the pauses grow, and leaving the editor ends them", async () => {
  const f = fixture(savedView("a"), { retryMs: [1, 60_000], save: offline });
  const stop = f.engine.start();
  await tick();
  f.change({ files: { "app.ts": "mine" } });
  await f.engine.flush();
  await pause(30);
  assert.equal(f.writes.length, 2);
  stop();

  const g = fixture(savedView("a"), { retryMs: [10], save: offline });
  const leave = g.engine.start();
  await tick();
  g.change({ files: { "app.ts": "mine" } });
  await g.engine.flush();
  leave();
  await pause(30);
  assert.equal(g.writes.length, 1);
});

test("creating a project is never tried again by itself, only when asked or back online", async (t) => {
  let down = true;
  const f = fixture(localView("new"), {
    retryMs: [1],
    list: async () => [],
    create: async () => (down ? offline() : summary("made")),
  });
  t.after(f.engine.start());
  await tick();
  await pause(20);
  assert.equal(f.creates.length, 1);
  assert.equal(f.state(), "error");
  down = false;
  await f.engine.retry();
  assert.equal(f.creates.length, 2);
  assert.equal(f.state(), "saved");
  assert.equal(f.read().projectId, "made");
  // Nothing unsaved: being online again changes nothing.
  await f.engine.retry();
  assert.equal(f.writes.length, 1);
});

test("a refused or conflicting save waits for the person", async (t) => {
  for (const answer of [
    { ok: false, error: "Too many files to save" } as const,
    { ok: false, conflict: true, workspace: remote("a", 7) } as const,
  ]) {
    const f = fixture(savedView("a"), { retryMs: [1], save: async () => answer });
    t.after(f.engine.start());
    await tick();
    f.change({ files: { "app.ts": "mine" } });
    await f.engine.flush();
    await pause(20);
    assert.equal(f.writes.length, 1);
  }
});

test("asking to save a project that could not be opened says why it cannot be saved", async (t) => {
  const f = fixture(savedView("a"), { load: offline });
  t.after(f.engine.start());
  await tick();
  f.change({ files: { "app.ts": "mine" } });
  const why = "Could not safely load the saved project. Reload to retry.";
  assert.deepEqual(f.notices, [why]);
  await f.engine.retry();
  assert.deepEqual(f.notices, [why]);
  await f.engine.retry(true);
  assert.deepEqual(f.notices, [why, why]);
  assert.equal(f.writes.length, 0);
});

test("a project the account does not have is not saved again, and can be left behind", async (t) => {
  const asked: string[] = [];
  const f = fixture(savedView("a"), {
    list: async () => [summary("b")],
    confirmDeparture: () => asked.push("departure") > 0,
    confirmLoss: () => asked.push("loss") > 0,
  });
  t.after(f.engine.start());
  await tick();
  assert.equal(f.state(), "error");
  assert.match(f.notices[0]!, /^This project is not in your account any more\. Download its files/);
  f.change({ files: { "app.ts": "typed after it was deleted" } });
  assert.equal(await f.engine.flush(), false);
  await f.engine.switchProject("b");
  assert.equal(f.read().projectId, "b");
  assert.deepEqual(asked, ["loss"], "one question, and it says what is lost");
  assert.equal(f.state(), "saved");
  f.change({ files: { "app.ts": "the next project saves as always" } });
  assert.equal(await f.engine.flush(), true);
  assert.deepEqual(
    f.writes.map((write) => write.projectId),
    ["b"],
  );
});

test("a project deleted while it is open says so at the next save", async (t) => {
  const f = fixture(savedView("a"), {
    save: async () => ({ ok: false, error: PROJECT_GONE }),
    confirmLoss: () => false,
  });
  t.after(f.engine.start());
  await tick();
  f.change({ files: { "app.ts": "edit" } });
  assert.equal(await f.engine.flush(), false);
  assert.match(f.notices.at(-1)!, /^This project is not in your account any more/);
  await f.engine.switchProject("b");
  assert.equal(f.read().projectId, "a", "the person chose to stay with their files");
  await assert.rejects(f.engine.createProject("next"), /cancelled/);
  assert.deepEqual(f.creates, [], "nothing is made before the answer");
  assert.equal(f.writes.length, 1);
});

test("an account that cannot take another project says why, once, and does not try by itself", async (t) => {
  for (const why of [
    TOO_MANY_PROJECTS,
    "Too many saves in a minute. Wait a few seconds and try again.",
  ]) {
    await t.test(why, async (t) => {
      const f = fixture(localView("import"), {
        create: async () => {
          throw new Error(why);
        },
      });
      t.after(f.engine.start());
      await tick();
      assert.equal(f.state(), "error");
      assert.deepEqual(f.notices, [why]);
      assert.equal(f.creates.length, 1);
      await f.engine.retry();
      assert.equal(f.creates.length, 1, "being online again changes nothing about it");
      await f.engine.retry(true);
      assert.equal(f.creates.length, 2, "the person can ask again, after deleting one");
      assert.deepEqual(f.writes, []);
    });
  }
});

test("an account without room keeps the files here, and says which way out there is", async (t) => {
  let full = true;
  const f = fixture(savedView("a"), {
    save: async (request) => (full ? { ok: false, error: NO_SPACE } : ok(request.baseRevision + 1)),
  });
  t.after(f.engine.start());
  await tick();
  f.change({ files: { "app.ts": "a much bigger file" } });
  assert.equal(await f.engine.flush(), false);
  assert.deepEqual(f.notices, [NO_SPACE]);
  full = false;
  await f.engine.retry(true);
  assert.equal(f.state(), "saved");
  assert.equal(f.writes.length, 2);
});

test("being online again starts no save when none failed", async (t) => {
  const f = fixture(localView("visitor"), { list: offline, create: offline });
  t.after(f.engine.start());
  await tick();
  assert.equal(f.state(), "local");
  await f.engine.retry();
  assert.equal(f.state(), "local");
  assert.deepEqual([f.creates.length, f.notices.length], [0, 0]);
});

/** The page is gone while its save is on the way, and comes back with what the browser kept. */
async function reloadMidSave(typedOn?: string, twice = false) {
  let calls = 0;
  const f = fixture(savedView("a"), {
    save: (data) =>
      twice && !calls++
        ? Promise.resolve({
            ok: false,
            conflict: true,
            workspace: savedAs(data.files, data.baseRevision + 1),
          })
        : new Promise(() => {}),
  });
  const leave = f.engine.start();
  await tick();
  f.change({ files: { "app.ts": "mine" } });
  void f.engine.flush();
  await tick();
  if (typedOn) f.change({ files: { "app.ts": typedOn } });
  const kept = {
    ...f.read(),
    sentSaves: readSentSaves(JSON.parse(JSON.stringify(f.read().sentSaves))),
  };
  leave();
  return { kept, revision: f.writes[0]!.baseRevision + 1 };
}
const savedAs = (files: Record<string, string>, revision: number) => ({
  ...remote("a", revision),
  files,
});

test("a page that reloads during its own save goes on from it", async (t) => {
  const { kept, revision } = await reloadMidSave();
  const f = fixture(kept, { load: async () => savedAs({ "app.ts": "mine" }, revision) });
  t.after(f.engine.start());
  await tick();
  assert.equal(f.state(), "saved");
  assert.equal(f.read().revision, revision);
  assert.deepEqual([f.writes.length, f.notices.length], [0, 0]);
});

test("and saves what was typed after it on top", async (t) => {
  const { kept, revision } = await reloadMidSave("mine, and more");
  const f = fixture(kept, { load: async () => savedAs({ "app.ts": "mine" }, revision) });
  t.after(f.engine.start());
  await tick();
  assert.equal(f.state(), "saved");
  assert.deepEqual(f.writes, [
    { projectId: "a", files: { "app.ts": "mine, and more" }, baseRevision: revision },
  ]);
  assert.equal(f.notices.length, 0);
});

test("a save that lands only after the reload is recognised too", async (t) => {
  const { kept, revision } = await reloadMidSave("mine, and more");
  const f = fixture(kept, {
    load: async () => savedAs({ "app.ts": "saved" }, revision - 1),
    save: async (data) =>
      data.baseRevision < revision
        ? { ok: false, conflict: true, workspace: savedAs({ "app.ts": "mine" }, revision) }
        : ok(data.baseRevision + 1),
  });
  t.after(f.engine.start());
  await tick();
  assert.equal(f.state(), "saved");
  assert.deepEqual(
    f.writes.map((write) => write.baseRevision),
    [revision - 1, revision],
  );
});

test("another device's save is still a conflict after a reload", async (t) => {
  const { kept, revision } = await reloadMidSave("mine, and more");
  for (const saved of [
    savedAs({ "app.ts": "theirs" }, revision),
    savedAs({ "app.ts": "mine" }, revision + 1),
  ]) {
    const f = fixture(kept, { load: async () => saved });
    t.after(f.engine.start());
    await tick();
    assert.equal(f.state(), "conflict");
    assert.equal(f.writes.length, 0);
  }
});

test("what the browser kept is read with care", () => {
  assert.deepEqual(readSentSaves("x"), []);
  assert.deepEqual(readSentSaves([null, 3, { projectId: "a", baseRevision: "1", hash: "h" }]), []);
});

test("a save the browser sends twice is not another device", async (t) => {
  // The first is taken without an answer. The second is refused, with the first as the saved copy.
  let taken: ProjectWorkspace | null = null;
  const f = fixture(savedView("a"), {
    save: async (data) => {
      if (taken && data.baseRevision === taken.revision) return ok(data.baseRevision + 1);
      taken ??= savedAs(data.files, data.baseRevision + 1);
      return { ok: false, conflict: true, workspace: taken };
    },
  });
  t.after(f.engine.start());
  await tick();
  f.change({ files: { "app.ts": "mine" } });
  await f.engine.flush();
  await tick();
  assert.equal(f.state(), "saved");
  assert.equal(f.notices.length, 0);
});

test("nor when the page reloads before the second one is refused", async (t) => {
  const { kept, revision } = await reloadMidSave("mine, and more", true);
  const f = fixture(kept, { load: async () => savedAs({ "app.ts": "mine" }, revision) });
  t.after(f.engine.start());
  await tick();
  assert.equal(f.state(), "saved");
});
