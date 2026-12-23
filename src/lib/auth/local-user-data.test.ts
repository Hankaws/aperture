import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LocalUserData, type BrowserStores, type KeyValueStore } from "./local-user-data.ts";

/** A Map-backed `Storage`, with the key order a browser would give. */
function store(
  initial: Record<string, string> = {},
): KeyValueStore & { dump(): Record<string, string> } {
  const map = new Map(Object.entries(initial));
  return {
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, String(v)),
    removeItem: (k) => void map.delete(k),
    dump: () => Object.fromEntries(map),
  };
}

function stores(local: Record<string, string> = {}, session: Record<string, string> = {}) {
  const l = store(local);
  const s = store(session);
  const both: BrowserStores = { local: l, session: s };
  return { both, l, s };
}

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
    assert.deepEqual(l.dump(), { ...DEVICE, [LocalUserData.WIPE_PENDING_KEY]: "1" });

    // The editor's pagehide flush writes the project back as the page goes.
    l.setItem("aperture-workspace-v2", '{"files":{"a.ts":"x"}}');
    l.setItem("aperture-my-chats", '[{"id":"c1","title":"Secret"}]');

    assert.equal(LocalUserData.settlePending(both), true);
    assert.deepEqual(l.dump(), DEVICE);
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
    assert.deepEqual(l.dump(), {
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
        Object.entries(l.dump()).filter(([key]) => key !== LocalUserData.VAULT_KEY),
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
