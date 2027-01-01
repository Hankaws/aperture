/**
 * Different projects, open in several tabs of one browser.
 *
 * The browser keeps one open project: the one somebody worked on last. A tab
 * with another one writes over it as soon as something is done there, and a
 * reload of the first tab used to show the other's project, its own work gone.
 * So what is written over is kept here, under the project's own name, until a
 * tab that shows that project writes it again. Each tab remembers which project
 * it shows, and a reload gives it that one back.
 *
 * Only the newest few are kept: a closed tab does not come back for its own.
 *
 * The same goes for a project that another one was opened in place of. Those have a list of their
 * own, so that opening one folder after another takes nothing from a tab that is still open. The
 * Open menu shows both (`earlierProjects` in `store.ts`).
 *
 * Imported by tests under bare node: relative `.ts` imports, storage passed in.
 */
import { LocalUserData, type BrowserStores, type KeyValueStore } from "../auth/local-user-data.ts";

type Named = { projectId: string | null; workspaceInstanceId: string };

/** How many projects of other tabs stay, besides the one somebody worked on last. */
export const OTHERS = 3;

/** How many projects stay that another one was opened in place of. */
export const EARLIER = 3;

const PREFIX = LocalUserData.OTHER_TAB_PREFIX;
const EARLIER_PREFIX = LocalUserData.EARLIER_PREFIX;
const TAB_KEY = "aperture-tab-project";

/** The same project has the same name in every tab: its account's, or that of this opening. */
export const nameOf = (project: Named) => project.projectId ?? project.workspaceInstanceId;

/** The kept ones, oldest first. A key is the prefix, when it was kept, and the project's name. */
function keys(store: KeyValueStore | null, prefix = PREFIX): string[] {
  const all = Array.from({ length: store?.length ?? 0 }, (_, i) => store?.key(i) ?? "");
  return all.filter((key) => key.startsWith(prefix)).sort();
}

const isOf = (key: string, name: string) => key.endsWith(`:${name}`);
const timeOf = (key: string) => Number(key.split(":")[1]);

/** Reading or tidying blocked storage changes nothing. */
function quietly<T>(run: () => T, otherwise: T): T {
  try {
    return run();
  } catch {
    return otherwise;
  }
}

function drop(store: KeyValueStore | null, names: (string | null)[]): void {
  for (const key of [...keys(store), ...keys(store, EARLIER_PREFIX)])
    if (names.some((name) => name !== null && isOf(key, name))) store?.removeItem(key);
}

/** Nothing of this project stays: it was deleted. */
export function forget(stores: BrowserStores, name: string): void {
  quietly(() => drop(stores.local, [name]), undefined);
}

/** Leaves only the `count` newest, for a browser that is out of room. */
export function keepNewest(stores: BrowserStores, count: number): void {
  quietly(() => {
    const all = keys(stores.local);
    for (const key of all.slice(0, Math.max(0, all.length - count))) stores.local?.removeItem(key);
  }, undefined);
}

/**
 * Another tab's project, about to be written over. Without room for it, it is as before: not kept.
 * An older copy of `coming`, the project that takes its place, goes in a moment, so it does not count.
 */
export function keepForTab(
  stores: BrowserStores,
  project: Named,
  text: string,
  now = Date.now(),
  coming?: Named,
): void {
  quietly(() => {
    drop(stores.local, [nameOf(project)]);
    const others = keys(stores.local).filter((key) => !coming || !isOf(key, nameOf(coming)));
    for (const key of others.slice(0, Math.max(0, others.length - (OTHERS - 1))))
      stores.local?.removeItem(key);
    stores.local?.setItem(`${PREFIX}${now}:${nameOf(project)}`, text);
  }, undefined);
}

/** Leaves only the `count` newest of the earlier projects. How many went. */
export function keepNewestEarlier(stores: BrowserStores, count: number): number {
  return quietly(() => {
    const all = keys(stores.local, EARLIER_PREFIX);
    const old = all.slice(0, Math.max(0, all.length - count));
    for (const key of old) stores.local?.removeItem(key);
    return old.length;
  }, 0);
}

/**
 * This tab's project, about to make place for another one. False when the browser has no room for
 * it: then the earlier ones are all still there.
 */
export function keepEarlier(
  stores: BrowserStores,
  project: Named,
  text: string,
  now = Date.now(),
): boolean {
  return quietly(() => {
    const { local } = stores;
    if (!local) return false;
    const mine = `${EARLIER_PREFIX}${now}:${nameOf(project)}`;
    const gone: [string, string][] = [];
    const older = () => keys(local, EARLIER_PREFIX).filter((key) => key !== mine);
    const takeOldest = () => {
      const key = older()[0];
      if (key === undefined) return false;
      gone.push([key, local.getItem(key) ?? ""]);
      local.removeItem(key);
      return true;
    };
    while (!quietly(() => (local.setItem(mine, text), true), false))
      if (!takeOldest()) {
        for (const [key, was] of gone) local.setItem(key, was);
        return false;
      }
    for (const key of [...keys(local), ...older()])
      if (isOf(key, nameOf(project))) local.removeItem(key);
    keepNewestEarlier(stores, EARLIER);
    return true;
  }, false);
}

/** This tab's project is among the earlier ones now, and stays there when the tab writes the next. */
export function tabLeft(stores: BrowserStores): void {
  quietly(() => stores.session?.removeItem(TAB_KEY), undefined);
}

export type Kept = { name: string; at: number; text: string };

/** All that is kept beside the browser's open project, newest first, each project once. */
export function allKept(stores: BrowserStores): Kept[] {
  return quietly(() => {
    const all = [...keys(stores.local), ...keys(stores.local, EARLIER_PREFIX)].map((key) => ({
      name: key.slice(key.indexOf(":", key.indexOf(":") + 1) + 1),
      at: timeOf(key),
      text: stores.local?.getItem(key) ?? "",
    }));
    all.sort((a, b) => b.at - a.at);
    return all.filter((one, i) => all.findIndex((other) => other.name === one.name) === i);
  }, []);
}

/** What another tab kept of this project, or null: then the browser's open project is the newest there is. */
export function keptOf(stores: BrowserStores, project: Named): string | null {
  return quietly(() => {
    const key = keys(stores.local)
      .filter((key) => isOf(key, nameOf(project)))
      .at(-1);
    return key === undefined ? null : (stores.local?.getItem(key) ?? null);
  }, null);
}

/** What is kept of the project this tab showed before it was loaded again. */
export function keptForThisTab(stores: BrowserStores): string | null {
  const name = quietly(() => stores.session?.getItem(TAB_KEY) ?? null, null);
  return allKept(stores).find((one) => one.name === name)?.text ?? null;
}

/** From now on this tab shows that project. */
export function tabShows(stores: BrowserStores, project: Named): void {
  quietly(() => stores.session?.setItem(TAB_KEY, nameOf(project)), undefined);
}

/**
 * This tab's project is the browser's open one again, so an older copy of it goes. So does one of
 * the project that was in this tab before: it was replaced here, and the person was asked first.
 */
export function tabWrote(stores: BrowserStores, project: Named): void {
  quietly(() => {
    const before = stores.session?.getItem(TAB_KEY) ?? null;
    drop(stores.local, [project.projectId, project.workspaceInstanceId, before]);
  }, undefined);
  tabShows(stores, project);
}
