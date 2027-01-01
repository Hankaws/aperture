import { test } from "node:test";
import assert from "node:assert/strict";
import { LocalUserData, type KeyValueStore } from "../auth/local-user-data.ts";
import {
  allKept,
  EARLIER,
  forget,
  keepEarlier,
  keepForTab,
  keepNewest,
  keepNewestEarlier,
  keptForThisTab,
  keptOf,
  OTHERS,
  tabLeft,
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

/** A browser with room for so many characters in all. */
function small(room: number) {
  const inner = store();
  const used = () =>
    Array.from({ length: inner.length }, (_, i) => inner.getItem(inner.key(i)!)!.length);
  return {
    get length() {
      return inner.length;
    },
    key: inner.key,
    getItem: inner.getItem,
    setItem: (key: string, value: string) => {
      const others = used().reduce((a, b) => a + b, 0) - (inner.getItem(key)?.length ?? 0);
      if (others + value.length > room) throw new Error("QuotaExceededError");
      inner.setItem(key, value);
    },
    removeItem: inner.removeItem,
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
  assert.equal(LocalUserData.isUserKey(`${LocalUserData.EARLIER_PREFIX}1:a`), true);
  assert.equal(LocalUserData.isUserKey("aperture-tab-project"), true);
});

test("a project another one was opened in place of stays, and its tab can go back to it", () => {
  const [one] = tabs();
  tabWrote(one!, visitor("a"));
  assert.equal(keepEarlier(one!, visitor("a"), "project a", 1000), true);
  tabLeft(one!);
  tabWrote(one!, visitor("b"));
  assert.deepEqual(allKept(one!), [{ name: "a", at: 1000, text: "project a" }]);
  tabShows(one!, visitor("a"));
  assert.equal(keptForThisTab(one!), "project a");
  // Once it is the open one again, the copy goes.
  tabWrote(one!, visitor("a"));
  assert.deepEqual(allKept(one!), []);
});

test("one folder after another takes nothing from a tab that is still open", () => {
  const [one, two] = tabs();
  tabShows(two!, visitor("open"));
  keepForTab(one!, visitor("open"), "still open", 1000);
  for (let i = 0; i < EARLIER + 2; i += 1) keepEarlier(one!, visitor(`p${i}`), `${i}`, 2000 + i);
  assert.equal(keptForThisTab(two!), "still open");
  assert.deepEqual(
    allKept(one!).map((kept) => kept.name),
    ["p4", "p3", "p2", "open"],
  );
  assert.equal(keepNewestEarlier(one!, 1), 2);
  assert.equal(keepNewestEarlier(one!, 1), 0);
});

test("nothing stays of a project that was deleted", () => {
  const [one] = tabs();
  keepForTab(one!, saved("prj_1", "x"), "in another tab", 1000);
  keepEarlier(one!, saved("prj_2", "y"), "stays", 2000);
  one!.local.setItem(`${LocalUserData.EARLIER_PREFIX}3000:prj_1`, "earlier");
  forget(one!, "prj_1");
  assert.deepEqual(
    allKept(one!).map((kept) => kept.name),
    ["prj_2"],
  );
});

test("a project is listed once, as it was last", () => {
  const [one] = tabs();
  keepForTab(one!, visitor("a"), "older", 1000);
  keepEarlier(one!, visitor("a"), "newer", 2000);
  keepEarlier(one!, saved("prj_1", "x"), "of an account", 1500);
  assert.deepEqual(
    allKept(one!).map((kept) => kept.text),
    ["newer", "of an account"],
  );
});

test("the oldest makes room for the newest, and one that fits nowhere takes nothing", () => {
  const [one] = tabs(small(10));
  keepEarlier(one!, visitor("a"), "aaaa", 1000);
  keepEarlier(one!, visitor("b"), "bbbb", 2000);
  assert.equal(keepEarlier(one!, visitor("c"), "cccc", 3000), true);
  assert.deepEqual(
    allKept(one!).map((kept) => kept.name),
    ["c", "b"],
  );
  assert.equal(keepEarlier(one!, visitor("d"), "d".repeat(11), 4000), false);
  assert.deepEqual(
    allKept(one!).map((kept) => kept.name),
    ["c", "b"],
  );
  assert.equal(keepEarlier({ local: null, session: null }, visitor("a"), "x"), false);
});

test("the project that comes back leaves its place to the one it follows", () => {
  const [one] = tabs();
  for (let i = 0; i < OTHERS; i += 1) keepForTab(one!, visitor(`p${i}`), `${i}`, 1000 + i);
  keepForTab(one!, visitor("open"), "was open", 2000, visitor("p2"));
  tabWrote(one!, visitor("p2"));
  assert.deepEqual(
    allKept(one!).map((kept) => kept.name),
    ["open", "p1", "p0"],
  );
});
