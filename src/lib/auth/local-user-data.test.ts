import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { LocalUserData, type BrowserStores, type KeyValueStore } from "./local-user-data.ts";

/** A Map-backed `Storage`, with the key order a browser would give. */
function store(initial: Record<string, string> = {}): KeyValueStore & { dump(): Record<string, string> } {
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

  it("leaves device settings, the stamp and the marker, and other sites' keys alone", () => {
    for (const key of Object.keys(DEVICE)) assert.equal(LocalUserData.isUserKey(key), false, key);
    assert.equal(LocalUserData.isUserKey(LocalUserData.OWNER_KEY), false);
    assert.equal(LocalUserData.isUserKey(LocalUserData.WIPE_PENDING_KEY), false);
  });
});

describe("LocalUserData.wipe", () => {
  it("removes the person's data from both stores and keeps the device's settings", () => {
    const { both, l, s } = stores(
      { ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" },
      { "aperture-composer-draft": "half a thought", "aperture-open-repo": "a/b", "aperture-chunk-reload": "1", "grok-auth.bearer-token": "t" },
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

  it("wipes a signed-out visitor's view of the last person's data: a session that ended another way", () => {
    const { both, l } = stores({ ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" });
    assert.equal(LocalUserData.claim(both, null), "wiped");
    assert.deepEqual(l.dump(), { ...DEVICE, [LocalUserData.WIPE_PENDING_KEY]: "1" });
  });

  it("wipes again on the next load, for what the page wrote back as it reloaded", () => {
    const { both, l } = stores({ ...PERSON, ...DEVICE, [LocalUserData.OWNER_KEY]: "u1" });
    assert.equal(LocalUserData.claim(both, null), "wiped");
    l.setItem("aperture-workspace-v2", PERSON["aperture-workspace-v2"]);
    assert.equal(LocalUserData.settlePending(both), true);
    assert.deepEqual(l.dump(), DEVICE);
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

  it("does nothing with blocked storage", () => {
    assert.equal(LocalUserData.claim({ local: null, session: null }, "u1"), "kept");
  });
});
