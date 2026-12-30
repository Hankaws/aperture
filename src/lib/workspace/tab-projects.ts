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
 * Imported by tests under bare node: relative `.ts` imports, storage passed in.
 */
import { LocalUserData, type BrowserStores, type KeyValueStore } from "../auth/local-user-data.ts";

type Named = { projectId: string | null; workspaceInstanceId: string };

/** How many projects of other tabs stay, besides the one somebody worked on last. */
export const OTHERS = 3;

const PREFIX = LocalUserData.OTHER_TAB_PREFIX;
const TAB_KEY = "aperture-tab-project";

/** The same project has the same name in every tab: its account's, or that of this opening. */
const nameOf = (project: Named) => project.projectId ?? project.workspaceInstanceId;

/** The kept ones, oldest first. A key is the prefix, when it was kept, and the project's name. */
function keys(store: KeyValueStore | null): string[] {
  const all = Array.from({ length: store?.length ?? 0 }, (_, i) => store?.key(i) ?? "");
  return all.filter((key) => key.startsWith(PREFIX)).sort();
}

const isOf = (key: string, name: string) => key.endsWith(`:${name}`);

/** Reading or tidying blocked storage changes nothing. */
function quietly<T>(run: () => T, otherwise: T): T {
  try {
    return run();
  } catch {
    return otherwise;
  }
}

function drop(store: KeyValueStore | null, names: (string | null)[]): void {
  for (const key of keys(store))
    if (names.some((name) => name !== null && isOf(key, name))) store?.removeItem(key);
}

/** Leaves only the `count` newest, for a browser that is out of room. */
export function keepNewest(stores: BrowserStores, count: number): void {
  quietly(() => {
    const all = keys(stores.local);
    for (const key of all.slice(0, Math.max(0, all.length - count))) stores.local?.removeItem(key);
  }, undefined);
}

/** Another tab's project, about to be written over. Without room for it, it is as before: not kept. */
export function keepForTab(
  stores: BrowserStores,
  project: Named,
  text: string,
  now = Date.now(),
): void {
  quietly(() => {
    drop(stores.local, [nameOf(project)]);
    keepNewest(stores, OTHERS - 1);
    stores.local?.setItem(`${PREFIX}${now}:${nameOf(project)}`, text);
  }, undefined);
}

/** What is kept of this project, or null: then the browser's open project is the newest there is. */
export function keptOf(stores: BrowserStores, project: Named): string | null {
  return read(stores, nameOf(project));
}

/** What is kept of the project this tab showed before it was loaded again. */
export function keptForThisTab(stores: BrowserStores): string | null {
  const name = quietly(() => stores.session?.getItem(TAB_KEY) ?? null, null);
  return name === null ? null : read(stores, name);
}

function read(stores: BrowserStores, name: string): string | null {
  return quietly(() => {
    const key = keys(stores.local)
      .filter((key) => isOf(key, name))
      .at(-1);
    return key === undefined ? null : (stores.local?.getItem(key) ?? null);
  }, null);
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
