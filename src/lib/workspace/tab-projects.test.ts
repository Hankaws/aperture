import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalUserData, type KeyValueStore } from "../auth/local-user-data.ts";
import {
  keepForTab,
  keepNewest,
  keptForThisTab,
  keptOf,
  OTHERS,
  tabShows,
  tabWrote,
} from "./tab-projects.ts";

function store(room = Infinity) {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (value.length > room) throw new Error("QuotaExceededError");
      map.set(key, value);
    },
    removeItem: (key: string) => void map.delete(key),
  } satisfies KeyValueStore;
}

/** A browser with two tabs: they share `local`, and each has a `session` of its own. */
const tabs = (local = store()) => [
  { local, session: store() },
  { local, session: store() },
];
const visitor = (id: string) => ({ projectId: null, workspaceInstanceId: id });
const saved = (id: string, opening: string) => ({ projectId: id, workspaceInstanceId: opening });

test("a tab gets back the project another tab wrote over", () => {
  const [one, two] = tabs();
  tabWrote(one!, visitor("a"));
  keepForTab(two!, visitor("a"), "project a");
  tabWrote(two!, visitor("b"));
  assert.equal(keptForThisTab(one!), "project a");
  assert.equal(keptForThisTab(two!), null, "its own is the browser's open one");
  assert.equal(keptOf(two!, visitor("a")), "project a");
});

test("a project that is the open one again has no older copy", () => {
  const [one, two] = tabs();
  keepForTab(two!, visitor("a"), "old a");
  keepForTab(one!, visitor("b"), "project b");
  tabWrote(one!, visitor("a"));
  assert.equal(keptForThisTab(one!), null);
  assert.equal(keptOf(one!, visitor("b")), "project b");
});

test("one that got its place in an account is known by both names", () => {
  const [one, two] = tabs();
  tabShows(one!, visitor("a"));
  keepForTab(two!, visitor("a"), "before it was saved");
  tabWrote(one!, saved("prj_1", "a"));
  assert.equal(one!.local.length, 0);
  // Opened from the account in another tab, it is another opening of the same project.
  keepForTab(two!, saved("prj_1", "a"), "project 1");
  assert.equal(keptOf(two!, saved("prj_1", "c")), "project 1");
});

test("a project that was replaced in its own tab goes", () => {
  const [one, two] = tabs();
  tabShows(one!, visitor("a"));
  keepForTab(two!, visitor("a"), "project a");
  tabWrote(one!, visitor("c"));
  assert.equal(one!.local.length, 0);
});

test("only the newest few stay, one of each project", () => {
  const [one] = tabs();
  for (let i = 0; i < OTHERS + 2; i += 1) keepForTab(one!, visitor(`p${i}`), `${i}`, 1000 + i);
  keepForTab(one!, visitor("p4"), "newer", 2000);
  assert.equal(one!.local.length, OTHERS);
  assert.equal(keptOf(one!, visitor("p0")), null);
  assert.equal(keptOf(one!, visitor("p4")), "newer");
  keepNewest(one!, 1);
  assert.deepEqual([one!.local.length, keptOf(one!, visitor("p4"))], [1, "newer"]);
});

test("a full or blocked browser keeps nothing, and does not fail", () => {
  const [full] = tabs(store(3));
  keepForTab(full!, visitor("a"), "too long");
  assert.equal(keptOf(full!, visitor("a")), null);
  const blocked = { local: null, session: null };
  keepForTab(blocked, visitor("a"), "x");
  tabWrote(blocked, visitor("a"));
  keepNewest(blocked, 0);
  assert.equal(keptForThisTab(blocked), null);
});

test("the copies belong to the person, not to the device", () => {
  assert.equal(LocalUserData.isUserKey(`${LocalUserData.OTHER_TAB_PREFIX}1:a`), true);
  assert.equal(LocalUserData.isUserKey("aperture-tab-project"), true);
});
