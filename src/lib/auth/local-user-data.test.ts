import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LocalUserData, type BrowserStores, type KeyValueStore } from "./local-user-data.ts";

/** A Map-backed `Storage`, with the key order a browser would give, and room for `room` characters. */
function store(
  initial: Record<string, string> = {},
  room = Infinity,
): KeyValueStore & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  const used = () => [...map].reduce((sum, [key, value]) => sum + key.length + value.length, 0);
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      if (used() - (map.get(k)?.length ?? -k.length) + v.length > room) throw new Error("full");
      map.set(k, String(v));
    },
    removeItem: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

function stores(
  local: Record<string, string> = {},
  session: Record<string, string> = {},
  room?: number,
) {
  const l = store(local, room);
  const s = store(session);
  const both: BrowserStores = { local: l, session: s };
  return { both, l, s };
}

/** What is there apart from the turn, whose value nobody can know, once that has begun. */
function inTurn(l: { dump(): Record<string, string> }) {
  const { [LocalUserData.TURN_KEY]: turn, ...rest } = l.dump();
  assert.ok(turn, "the data changed hands without a new turn");
  return rest;
}

/** The project as the editor saves it: each opening has its own ID, and only one in an account names it. */
const project = (opening: string, more: Record<string, unknown> = {}) =>
  JSON.stringify({ name: "harbor-api", projectId: null, workspaceInstanceId: opening, ...more });
const KEPT = project("a", { projectId: "prj_1", messages: [{ role: "user", content: "Fix it" }] });
const MADE = project("b", { files: { "made.ts": "signed out" } });
const {
  OWNER_KEY,
  VAULT_KEY,
  WORKSPACE_KEY,
  SET_ASIDE_PREFIX,
  OTHER_TAB_PREFIX,
  EARLIER_PREFIX,
  TURN_KEY,
} = LocalUserData;

const PERSON = {
  "aperture-my-bot": '{"name":"Zorbo"}',
  "aperture-my-chats": '[{"id":"c1","title":"Secret"}]',
  "aperture-workspace-v2": '{"files":{"a.ts":"x"}}',
  "aperture-standing": "[]",
  "aperture-project-started": "1",
  "aperture-bots-pulse": "{}",
  "aperture-bot-chat:owner/repo": "[]",
  "aperture-summon-chat": "c1",
  "aperture-bot-selected": "bot1",
  "aperture-bot-bubbles": "{}",
  "aperture-bot-dismissed-ideas": "[]",
  "aperture-bot-dismissed-skills": "[]",
  "aperture-crew": "[]",
  "aperture-background-runs": "[]",
  "aperture-local-model": '{"url":"http://localhost:11434"}',
  "aperture-github-token": "ghp_x",
  "aperture:mistakes:v1:proj": "[]",
};

const DEVICE = {
  "aperture-theme": "dark",
  "aperture-density": "compact",
  "aperture-layout-prefs": "{}",
  "aperture-panels:editor:a,b": "[30,70]",
  "aperture-sidebar-folded": "1",
  "unrelated-site-key": "keep",
};

describe("LocalUserData.isUserKey", () => {
  it("treats every key the person made as theirs, including ones with a name after the prefix", () => {
    for (const key of Object.keys(PERSON)) assert.equal(LocalUserData.isUserKey(key), true, key);
  });

  it("treats a key nobody classified as the person's: wiped unless named a device setting", () => {
    assert.equal(LocalUserData.isUserKey("aperture-some-future-key"), true);
    assert.equal(LocalUserData.isUserKey("aperture:future:v2:x"), true);
  });

  it("leaves device settings, the stamp, the marker, the vault and other sites' keys alone", () => {
    for (const key of Object.keys(DEVICE)) assert.equal(LocalUserData.isUserKey(key), false, key);
    assert.equal(LocalUserData.isUserKey(LocalUserData.TURN_KEY), false);
    assert.equal(LocalUserData.isUserKey(LocalUserData.OWNER_KEY), false);
    assert.equal(LocalUserData.isUserKey(LocalUserData.WIPE_PENDING_KEY), false);
    assert.equal(LocalUserData.isUserKey(LocalUserData.VAULT_KEY), false);
  });
});

describe("LocalUserData.wipe", () => {
  it("removes the person's data from both stores and keeps the device's settings", () => {
    const { both, l, s } = stores(
      { ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" },
      {
        "aperture-composer-draft": "half a thought",
        "aperture-open-repo": "a/b",
        "aperture-chunk-reload": "1",
        "grok-auth.bearer-token": "t",
      },
    );
    const removed = LocalUserData.wipe(both);
    assert.equal(removed, Object.keys(PERSON).length + 2);
    assert.deepEqual(l.dump(), DEVICE);
    assert.deepEqual(s.dump(), { "aperture-chunk-reload": "1", "grok-auth.bearer-token": "t" });
  });

  it("copes with blocked storage", () => {
    assert.equal(LocalUserData.wipe({ local: null, session: null }), 0);
    const throwing: KeyValueStore = {
      length: 1,
      key: () => {
        throw new Error("blocked");
      },
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    };
    assert.equal(LocalUserData.wipe({ local: throwing, session: null }), 0);
  });
});

describe("LocalUserData.signedOut and settlePending", () => {
  it("wipes now, and marks the next page load to wipe what the leaving page wrote back", () => {
    const { both, l } = stores({ ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" });
    LocalUserData.signedOut(both);
    assert.deepEqual(inTurn(l), { ...DEVICE, [LocalUserData.WIPE_PENDING_KEY]: "1" });

    // The editor's pagehide flush writes the project back as the page goes.
    l.setItem("aperture-workspace-v2", '{"files":{"a.ts":"x"}}');
    l.setItem("aperture-my-chats", '[{"id":"c1","title":"Secret"}]');

    assert.equal(LocalUserData.settlePending(both), true);
    assert.deepEqual(inTurn(l), DEVICE);
  });

  it("does nothing when no sign-out is pending, and only once", () => {
    const { both, l } = stores({ ...PERSON });
    assert.equal(LocalUserData.settlePending(both), false);
    assert.deepEqual(l.dump(), PERSON);
    LocalUserData.signedOut(both);
    assert.equal(LocalUserData.settlePending(both), true);
    l.setItem("aperture-my-bot", "made after, as a new visitor");
    assert.equal(LocalUserData.settlePending(both), false);
    assert.equal(l.getItem("aperture-my-bot"), "made after, as a new visitor");
  });
});

describe("LocalUserData.claim", () => {
  it("keeps data stamped for the person who is here", () => {
    const { both, l } = stores({ ...PERSON, [LocalUserData.OWNER_KEY]: "u1" });
    assert.equal(LocalUserData.claim(both, "u1"), "kept");
    assert.deepEqual(l.dump(), { ...PERSON, [LocalUserData.OWNER_KEY]: "u1" });
  });

  it("adopts data made before sign-in, so a visitor's first project goes with them", () => {
    const { both, l } = stores({ ...PERSON });
    assert.equal(LocalUserData.claim(both, "u1"), "adopted");
    assert.equal(l.getItem(LocalUserData.OWNER_KEY), "u1");
    assert.equal(l.getItem("aperture-workspace-v2"), PERSON["aperture-workspace-v2"]);
  });

  it("wipes one person's data when someone else is here, and stamps the new person", () => {
    const { both, l } = stores({ ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" });
    assert.equal(LocalUserData.claim(both, "u2"), "wiped");
    assert.deepEqual(inTurn(l), {
      ...DEVICE,
      [LocalUserData.OWNER_KEY]: "u2",
      [LocalUserData.WIPE_PENDING_KEY]: "1",
    });
  });

  it("locks, and does not destroy, the last person's data when a session ended another way", () => {
    const { both, l, s } = stores(
      { ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" },
      { "aperture-composer-draft": "a half-written secret" },
    );
    assert.equal(LocalUserData.claim(both, null), "locked");
    assert.equal(l.getItem("aperture-workspace-v2"), null);
    assert.equal(l.getItem("aperture-my-bot"), null);
    assert.equal(s.getItem("aperture-composer-draft"), null);
    assert.deepEqual(
      { ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" },
      Object.fromEntries(
        Object.entries(inTurn(l)).filter(([key]) => key !== LocalUserData.VAULT_KEY),
      ),
    );
    const vault = LocalUserData.readVault(l);
    assert.equal(vault?.owner, "u1");
    assert.equal(vault?.local["aperture-my-bot"], PERSON["aperture-my-bot"]);
    assert.equal(vault?.local["aperture-workspace-v2"], PERSON["aperture-workspace-v2"]);
    assert.equal(vault?.session["aperture-composer-draft"], "a half-written secret");
    assert.equal(vault?.local["aperture-local-model"], PERSON["aperture-local-model"]);
    assert.equal(vault?.local["aperture-github-token"], undefined);
    assert.equal(l.getItem("aperture-github-token"), null);
    assert.equal(l.getItem(LocalUserData.WIPE_PENDING_KEY), null);
  });

  it("folds what the leaving page wrote back into the vault, then is idle", () => {
    const { both, l } = stores({ ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" });
    assert.equal(LocalUserData.claim(both, null), "locked");
    l.setItem("aperture-workspace-v2", '{"files":{"new.ts":"unsynced"}}');
    assert.equal(LocalUserData.settleLock(both), true);
    assert.equal(l.getItem("aperture-workspace-v2"), null);
    assert.equal(
      LocalUserData.readVault(l)?.local["aperture-workspace-v2"],
      '{"files":{"new.ts":"unsynced"}}',
    );
    assert.equal(LocalUserData.claim(both, null), "kept");
    assert.equal(LocalUserData.settleLock(both), false);
  });

  it("restores a locked vault when the same person signs back in", () => {
    const { both, l, s } = stores(
      { ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" },
      { "aperture-composer-draft": "a half-written secret" },
    );
    assert.equal(LocalUserData.claim(both, null), "locked");
    assert.equal(LocalUserData.claim(both, "u1"), "restored");
    assert.equal(l.getItem("aperture-my-bot"), PERSON["aperture-my-bot"]);
    assert.equal(l.getItem("aperture-workspace-v2"), PERSON["aperture-workspace-v2"]);
    assert.equal(s.getItem("aperture-composer-draft"), "a half-written secret");
    assert.equal(l.getItem(LocalUserData.VAULT_KEY), null);
    assert.equal(l.getItem(LocalUserData.OWNER_KEY), "u1");
    assert.equal(LocalUserData.claim(both, "u1"), "kept");
  });

  it("wipes a locked vault when a different person signs in", () => {
    const { both, l } = stores({ ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" });
    assert.equal(LocalUserData.claim(both, null), "locked");
    assert.equal(LocalUserData.claim(both, "u2"), "wiped");
    assert.equal(l.getItem(LocalUserData.VAULT_KEY), null);
    assert.equal(l.getItem("aperture-my-bot"), null);
    assert.equal(l.getItem(LocalUserData.OWNER_KEY), "u2");
    assert.equal(l.getItem(LocalUserData.WIPE_PENDING_KEY), "1");
  });

  it("keeps a signed-out visitor's own data", () => {
    const { both, l } = stores({ ...PERSON });
    assert.equal(LocalUserData.claim(both, null), "kept");
    assert.deepEqual(l.dump(), PERSON);
  });

  it("is idempotent: the reload after a wipe finds nothing more to do", () => {
    const { both } = stores({ ...PERSON, [LocalUserData.OWNER_KEY]: "u1" });
    assert.equal(LocalUserData.claim(both, "u2"), "wiped");
    assert.equal(LocalUserData.settlePending(both), true);
    assert.equal(LocalUserData.claim(both, "u2"), "adopted");
    assert.equal(LocalUserData.claim(both, "u2"), "kept");
  });

  it("signedOut discards a vault, so an explicit Sign out cannot be undone by signing back in", () => {
    const { both, l } = stores({ ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" });
    assert.equal(LocalUserData.claim(both, null), "locked");
    LocalUserData.signedOut(both);
    assert.equal(l.getItem(LocalUserData.VAULT_KEY), null);
    assert.equal(LocalUserData.claim(both, "u1"), "adopted");
    assert.equal(l.getItem("aperture-my-bot"), null);
  });

  it("does nothing with blocked storage", () => {
    assert.equal(LocalUserData.claim({ local: null, session: null }, "u1"), "kept");
  });
});

describe("LocalUserData.lock strips secrets", () => {
  const secret = "SMOKE_SECRET=super-secret-should-never-be-vaulted";
  const workspace = {
    name: "harbor-api",
    files: {
      "src/store.ts": "export const n = 1;\n",
      ".env": secret,
      id_rsa: "not-a-pem-just-a-secret-file",
    },
    checkpoints: [
      {
        id: "c1",
        before: { ".env": secret, "src/store.ts": "old" },
        left: { ".env": `${secret}-2`, "src/store.ts": true },
      },
    ],
    commits: [{ id: "m1", before: { ".env": secret }, left: { ".env": `${secret}-2` } }],
    messages: [
      {
        id: "a1",
        role: "assistant",
        edits: [
          { id: "e1", path: ".env", oldText: "", newText: secret },
          { id: "e2", path: "src/store.ts", oldText: "old", newText: "export const n = 1;\n" },
        ],
      },
    ],
  };

  it("strips secret files from the project before locking it, and keeps the rest", () => {
    const { both, l } = stores({
      ...DEVICE,
      [LocalUserData.OWNER_KEY]: "u1",
      "aperture-workspace-v2": JSON.stringify(workspace),
      "aperture-github-token": "leftover-github-token-value",
      "aperture-local-model": '{"base":"http://127.0.0.1:11434/v1","model":"qwen"}',
    });
    assert.equal(LocalUserData.claim(both, null), "locked");
    const vault = LocalUserData.readVault(l);
    assert.ok(vault);
    const raw = vault.local["aperture-workspace-v2"];
    assert.equal(typeof raw, "string");
    assert.equal(raw.includes(secret), false);
    assert.equal(".env" in JSON.parse(raw).files, false);
    assert.equal("id_rsa" in JSON.parse(raw).files, false);
    assert.equal(raw.includes("leftover-github-token-value"), false);
    const parsed = JSON.parse(raw) as {
      files: Record<string, string>;
      checkpoints: { before: Record<string, string>; left: unknown }[];
      commits: { before: Record<string, string>; left: unknown }[];
      messages: { edits: { path: string; newText: string }[] }[];
    };
    assert.deepEqual(Object.keys(parsed.files).sort(), ["src/store.ts"]);
    assert.equal(parsed.files["src/store.ts"], "export const n = 1;\n");
    assert.equal(parsed.checkpoints[0]?.before[".env"], undefined);
    assert.equal(parsed.checkpoints[0]?.before["src/store.ts"], "old");
    assert.deepEqual(parsed.checkpoints[0]?.left, { "src/store.ts": true });
    assert.equal(parsed.commits[0]?.before[".env"], undefined);
    assert.deepEqual(parsed.commits[0]?.left, {});
    const envEdit = parsed.messages[0]?.edits.find((edit) => edit.path === ".env");
    assert.equal(envEdit?.newText, "");
    assert.equal(
      parsed.messages[0]?.edits.find((edit) => edit.path === "src/store.ts")?.newText,
      "export const n = 1;\n",
    );
    assert.equal(vault.local["aperture-github-token"], undefined);
    assert.equal(l.getItem("aperture-github-token"), null);
    assert.equal(
      vault.local["aperture-local-model"],
      '{"base":"http://127.0.0.1:11434/v1","model":"qwen"}',
    );
  });

  it("cleans a vault that was locked before this rule, on the next load", () => {
    const dirty = JSON.stringify({ files: { ".env": secret, "src/index.ts": "ok" } });
    const { both, l } = stores({
      ...DEVICE,
      [LocalUserData.OWNER_KEY]: "u1",
      [LocalUserData.VAULT_KEY]: JSON.stringify({
        owner: "u1",
        local: {
          "aperture-workspace-v2": dirty,
          "aperture-github-token": "leftover-github-token-value",
        },
        session: {},
      }),
    });
    assert.equal(LocalUserData.settleLock(both), false);
    const vault = LocalUserData.readVault(l);
    const raw = vault?.local["aperture-workspace-v2"] ?? "";
    assert.equal(raw.includes(secret), false);
    assert.deepEqual(Object.keys(JSON.parse(raw).files), ["src/index.ts"]);
    assert.equal(vault?.local["aperture-github-token"], undefined);
  });

  it("does not lock a project blob it cannot inspect", () => {
    const { both, l } = stores({
      ...DEVICE,
      [LocalUserData.OWNER_KEY]: "u1",
      "aperture-workspace-v2": "not-json " + secret,
    });
    assert.equal(LocalUserData.claim(both, null), "locked");
    assert.equal(LocalUserData.readVault(l)?.local["aperture-workspace-v2"], undefined);
    assert.equal(l.getItem("aperture-workspace-v2"), null);
  });
});

describe("LocalUserData, while a vault waits", () => {
  /** u1's session is over, and the page has loaded again: nobody is signed in. */
  function locked(room?: number) {
    const all = stores(
      { ...PERSON, ...DEVICE, [WORKSPACE_KEY]: KEPT, [OWNER_KEY]: "u1" },
      { "aperture-composer-draft": "a half-written secret" },
      room,
    );
    LocalUserData.open(all.both);
    assert.equal(LocalUserData.claim(all.both, null), "locked");
    LocalUserData.open(all.both);
    return all;
  }

  it("leaves what is made signed out where it is, and out of the vault", () => {
    const { both, l } = locked();
    l.setItem(WORKSPACE_KEY, MADE);
    for (let load = 0; load < 2; load += 1) {
      LocalUserData.open(both);
      assert.equal(LocalUserData.claim(both, null), "kept");
      assert.equal(l.getItem(WORKSPACE_KEY), MADE);
      assert.equal(LocalUserData.readVault(l)?.local[WORKSPACE_KEY], KEPT);
    }
  });

  it("gives everything back to the same person, and sets aside what was made signed out", () => {
    const { both, l, s } = locked();
    l.setItem(WORKSPACE_KEY, MADE);
    let went = 0;
    assert.equal(
      LocalUserData.claim(both, "u1", () => {
        went += 1;
        assert.equal(l.getItem(WORKSPACE_KEY), MADE, "asked for its last edits before the change");
      }),
      "restored",
    );
    assert.equal(went, 1);
    assert.equal(l.getItem(WORKSPACE_KEY), KEPT);
    assert.equal(s.getItem("aperture-composer-draft"), "a half-written secret");
    const aside = Object.keys(l.dump()).filter((key) => key.startsWith(SET_ASIDE_PREFIX));
    assert.equal(aside.length, 1);
    assert.equal(l.getItem(aside[0]!), MADE);
    assert.equal(l.getItem(VAULT_KEY), null);
    LocalUserData.open(both);
    assert.equal(LocalUserData.claim(both, "u1"), "kept");
    assert.equal(l.getItem(WORKSPACE_KEY), KEPT);
  });

  it("gives somebody else what was made signed out, and never the vault", () => {
    const { both, l } = locked();
    l.setItem(WORKSPACE_KEY, MADE);
    assert.equal(LocalUserData.claim(both, "u2"), "adopted");
    assert.deepEqual(inTurn(l), { ...DEVICE, [WORKSPACE_KEY]: MADE, [OWNER_KEY]: "u2" });
  });

  it("keeps the locked project when a version before this one left the stamp and a visitor's page", () => {
    const { both, l } = stores({
      [OWNER_KEY]: "u1",
      [WORKSPACE_KEY]: MADE,
      [VAULT_KEY]: JSON.stringify({ owner: "u1", local: { [WORKSPACE_KEY]: KEPT }, session: {} }),
    });
    LocalUserData.open(both);
    assert.equal(LocalUserData.readVault(l)?.local[WORKSPACE_KEY], KEPT);
    assert.equal(l.getItem(WORKSPACE_KEY), MADE);
    assert.equal(l.getItem(OWNER_KEY), null);
  });

  it("does not show a visitor the saved project that a tab of the locked person still writes", () => {
    const { both, l } = locked();
    const newer = project("a", { projectId: "prj_1", files: { "a.ts": "typed since" } });
    l.setItem(WORKSPACE_KEY, newer);
    l.setItem("aperture-my-bot", "the visitor's");
    LocalUserData.open(both);
    assert.equal(l.getItem(WORKSPACE_KEY), null);
    assert.equal(LocalUserData.readVault(l)?.local[WORKSPACE_KEY], newer);
    assert.equal(l.getItem("aperture-my-bot"), "the visitor's");
    // Another project of theirs does not take the place of the locked one.
    l.setItem(WORKSPACE_KEY, project("c", { projectId: "prj_2" }));
    LocalUserData.open(both);
    assert.equal(l.getItem(WORKSPACE_KEY), null);
    assert.equal(LocalUserData.readVault(l)?.local[WORKSPACE_KEY], newer);
  });

  it("knows the tab whose person is gone, and hides that tab's own keys too", () => {
    const { both, l } = locked();
    assert.equal(LocalUserData.signedOutHere, true);
    LocalUserData.open(both);
    assert.equal(LocalUserData.signedOutHere, false, "only at the first page load");
    // A second tab of the same person, and one that belonged to somebody else.
    for (const [shown, waits] of [
      ["u1", true],
      ["u3", false],
    ] as const) {
      const s = store({
        [OWNER_KEY]: shown,
        "aperture-composer-draft": "typed in the other tab",
        "aperture-open-repo": `${shown}/repo`,
        "aperture-chunk-reload": "1",
      });
      LocalUserData.open({ local: l, session: s });
      assert.equal(LocalUserData.signedOutHere, waits);
      assert.deepEqual(s.dump(), { "aperture-chunk-reload": "1" });
    }
    const vault = LocalUserData.readVault(l);
    assert.deepEqual(vault?.session, {
      "aperture-composer-draft": "a half-written secret",
      "aperture-open-repo": "u1/repo",
    });
  });

  for (const [what, key] of [
    ["was set aside", `${SET_ASIDE_PREFIX}1`],
    ["another tab has open", `${OTHER_TAB_PREFIX}1:b`],
    ["was open earlier", `${EARLIER_PREFIX}1:b`],
  ] as const)
    it(`strips secret files from a project that ${what} as well`, () => {
      const { both, l } = stores({
        [OWNER_KEY]: "u1",
        [key]: project("b", { files: { ".env": "KEY=value", "a.ts": "x" } }),
      });
      assert.equal(LocalUserData.claim(both, null), "locked");
      assert.equal(l.getItem(key), null);
      const kept = LocalUserData.readVault(l)?.local[key] ?? "";
      assert.deepEqual(JSON.parse(kept).files, { "a.ts": "x" });
    });

  it("has room for the open project before those of other tabs and earlier ones", () => {
    const other = `${OTHER_TAB_PREFIX}1:b`;
    const earlier = `${EARLIER_PREFIX}1:c`;
    const large = "x".repeat(2000);
    const open = project("a", { projectId: "prj_1", files: { "a.ts": large } });
    const { both, l } = stores(
      {
        [OWNER_KEY]: "u1",
        [WORKSPACE_KEY]: open,
        [other]: project("b", { files: { b: large } }),
        [earlier]: project("c", { files: { c: large } }),
      },
      {},
      4000,
    );
    assert.equal(LocalUserData.claim(both, null), "locked");
    assert.deepEqual(Object.keys(LocalUserData.readVault(l)?.local ?? {}), [WORKSPACE_KEY]);
  });

  it("removes other tabs' projects with the rest on Sign out", () => {
    const { both, l } = stores({ [OWNER_KEY]: "u1", [`${OTHER_TAB_PREFIX}1:b`]: MADE });
    LocalUserData.signedOut(both);
    assert.deepEqual(
      Object.keys(l.dump()).filter((key) => key.startsWith(OTHER_TAB_PREFIX)),
      [],
    );
  });

  it("locks without the undo history when the browser has no room for all of it", () => {
    const history = [{ id: "c1", before: { "a.ts": '"\n'.repeat(400) } }];
    const big = project("a", { projectId: "prj_1", files: { "a.ts": "x" }, checkpoints: history });
    const local = { "aperture-my-bot": "Zorbo", [WORKSPACE_KEY]: big, [OWNER_KEY]: "u1" };
    const { both, l } = stores(local, {}, JSON.stringify(local).length);
    assert.equal(LocalUserData.claim(both, null), "locked");
    const vault = LocalUserData.readVault(l);
    assert.equal(vault?.local["aperture-my-bot"], "Zorbo");
    const kept = JSON.parse(vault?.local[WORKSPACE_KEY] ?? "{}");
    assert.deepEqual([kept.projectId, kept.files], ["prj_1", { "a.ts": "x" }]);
    assert.equal("checkpoints" in kept, false);
  });

  it("gives back a project that does not fit in the browser twice", () => {
    const large = project("a", { projectId: "prj_1", files: { "a.ts": "x".repeat(4000) } });
    const { both, l } = stores({ [OWNER_KEY]: "u1", [WORKSPACE_KEY]: large }, {}, 5000);
    assert.equal(LocalUserData.claim(both, null), "locked");
    LocalUserData.open(both);
    assert.equal(LocalUserData.claim(both, "u1"), "restored");
    assert.equal(l.getItem(WORKSPACE_KEY), large);
  });
});

describe("LocalUserData.pageState", () => {
  const signedIn = () => stores({ ...PERSON, [OWNER_KEY]: "u1" });

  it("is current until the data changes hands, here or in another tab", () => {
    const { both, l } = signedIn();
    LocalUserData.open(both);
    assert.equal(LocalUserData.pageState(both), "current");
    assert.equal(LocalUserData.claim(both, "u1"), "kept");
    assert.equal(LocalUserData.pageState(both), "current");
    l.setItem(TURN_KEY, "another tab's");
    assert.equal(LocalUserData.pageState(both), "outdated");
    LocalUserData.open(both);
    assert.equal(LocalUserData.pageState(both), "current", "a page load reads the new data");
    l.removeItem(TURN_KEY);
    assert.equal(LocalUserData.pageState(both), "current", "site data was cleared");
  });

  it("is leaving once this page locked, gave back or wiped the data", () => {
    const moves: [string, (both: BrowserStores) => void][] = [
      ["locked", (both) => LocalUserData.claim(both, null)],
      ["wiped", (both) => LocalUserData.claim(both, "u2")],
      ["signed out", (both) => LocalUserData.signedOut(both)],
      [
        "restored",
        (both) => {
          LocalUserData.claim(both, null);
          LocalUserData.open(both);
          assert.equal(LocalUserData.claim(both, "u1"), "restored");
        },
      ],
    ];
    for (const [name, move] of moves) {
      const { both, l } = signedIn();
      LocalUserData.open(both);
      move(both);
      assert.equal(LocalUserData.pageState(both), "leaving", name);
      assert.ok(l.getItem(TURN_KEY), `${name}: the other tabs are not told`);
    }
  });

  it("leaves other tabs alone when somebody's first sign-in takes over what is there", () => {
    const { both, l } = stores({ ...PERSON });
    LocalUserData.open(both);
    assert.equal(LocalUserData.claim(both, "u1"), "adopted");
    assert.equal(l.getItem(TURN_KEY), null);
    assert.equal(LocalUserData.isOf(both, "u1"), true);
    assert.equal(LocalUserData.isOf(both, "u2"), false);
  });

  it("tells no other tab where each has a session of its own", () => {
    const { both, l } = signedIn();
    const preview = { ...both, perTab: true };
    LocalUserData.open(preview);
    assert.equal(LocalUserData.claim(preview, null), "locked");
    assert.equal(LocalUserData.pageState(preview), "leaving");
    assert.equal(l.getItem(TURN_KEY), null);
  });
});
