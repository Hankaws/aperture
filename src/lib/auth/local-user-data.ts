/**
 * What this browser keeps for one person: their bot, chats, saved project and
 * everything the editor remembers about the work. All of it sits in
 * `localStorage` and `sessionStorage` under `aperture…` keys, and none of it
 * may outlive the person who made it: the next visitor on a shared computer
 * must never see it, signed out or signed in as someone else.
 *
 * The rule is "every `aperture…` key is the person's, except the few that are
 * about the device". A new key is therefore wiped by default, and keeping one
 * takes a line in `DEVICE_KEYS` — the safe way round for a key nobody thought
 * about. (There is no IndexedDB, Cache Storage or service worker in the app to
 * clear; the account's own copy lives on the server.)
 *
 * Three moments use it:
 *
 * - **Sign-out** wipes, and leaves a pending marker. The page leaves for `/`,
 *   and `pagehide` handlers (the editor flushes its project then) can write
 *   the project back as the page goes; the next page load wipes again before
 *   anything reads it.
 * - **A session that ended some other way** (expired, signed out in another
 *   tab) is caught by the owner stamp: data stamped for a person, and no
 *   session or another one, is wiped.
 * - **Sign-in** stamps the data with the person's id. Data made before any
 *   sign-in has no stamp and is adopted, which is how a visitor's first
 *   project moves into their new account.
 *
 * Imported by tests under bare node, so: relative `.ts` imports only, no
 * parameter properties, and storage passed in rather than read from `window`.
 */

/** The slice of `Storage` this module uses, so a test can pass a Map-backed one. */
export type KeyValueStore = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/** The browser's two stores; either is null when storage is blocked. */
export type BrowserStores = { local: KeyValueStore | null; session: KeyValueStore | null };

/** What `claim` did with the data that was there. */
export type ClaimOutcome = "kept" | "adopted" | "wiped";

export class LocalUserData {
  /** Settings of this device, not of a person: they survive sign-out and a change of person. */
  static readonly DEVICE_KEYS: ReadonlySet<string> = new Set([
    "aperture-theme",
    "aperture-density",
    "aperture-layout-prefs",
    "aperture-sidebar-folded",
    "aperture-run-preview-scripts",
    "aperture-debug",
    "aperture-first-run-dismissed",
    "aperture-tour-hidden",
    "aperture-checks-explained",
    "aperture-demo-next-dismissed",
    "aperture-plan-first",
    "aperture-chunk-reload",
  ]);

  /** Prefixes of device keys that carry a name after them (panel sizes per layout). */
  static readonly DEVICE_PREFIXES: readonly string[] = ["aperture-panels:"];

  /** Whose data this browser holds: the person's id. */
  static readonly OWNER_KEY = "aperture-local-owner";

  /** Set at sign-out; the next page load wipes again, then clears it. */
  static readonly WIPE_PENDING_KEY = "aperture-wipe-pending";

  /** True for a key the person made, so one to wipe. */
  static isUserKey(key: string): boolean {
    if (!key.startsWith("aperture")) return false;
    if (key === LocalUserData.OWNER_KEY || key === LocalUserData.WIPE_PENDING_KEY) return false;
    if (LocalUserData.DEVICE_KEYS.has(key)) return false;
    return !LocalUserData.DEVICE_PREFIXES.some((prefix) => key.startsWith(prefix));
  }

  /** Remove every person's key from one store; the number removed. */
  static wipeStore(store: KeyValueStore | null): number {
    if (!store) return 0;
    try {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (key !== null && LocalUserData.isUserKey(key)) keys.push(key);
      }
      for (const key of keys) store.removeItem(key);
      return keys.length;
    } catch {
      return 0;
    }
  }

  /** Remove everything the person made, here and in this tab; the number of keys removed. */
  static wipe(stores: BrowserStores): number {
    const removed = LocalUserData.wipeStore(stores.local) + LocalUserData.wipeStore(stores.session);
    LocalUserData.tryRemove(stores.local, LocalUserData.OWNER_KEY);
    return removed;
  }

  /** The person signed out: wipe, and have the next page load wipe again. */
  static signedOut(stores: BrowserStores): number {
    const removed = LocalUserData.wipe(stores);
    LocalUserData.trySet(stores.local, LocalUserData.WIPE_PENDING_KEY, "1");
    return removed;
  }

  /**
   * Run at page load, before anything reads the data: finish a sign-out whose
   * page wrote some of it back while leaving. True when it wiped.
   */
  static settlePending(stores: BrowserStores): boolean {
    if (!stores.local) return false;
    let pending: string | null = null;
    try {
      pending = stores.local.getItem(LocalUserData.WIPE_PENDING_KEY);
    } catch {
      return false;
    }
    if (pending === null) return false;
    LocalUserData.wipe(stores);
    LocalUserData.tryRemove(stores.local, LocalUserData.WIPE_PENDING_KEY);
    return true;
  }

  /**
   * Reconcile the data with who the session says is here, once it has said
   * (`userId` null: signed out). Never call it while the session is loading or
   * failed to load: "unknown" is not "signed out".
   *
   * - Stamped for this person: kept.
   * - Stamped for someone else, or for a person with nobody signed in: wiped,
   *   and the caller should reload so nothing in memory outlives it. The next
   *   load wipes once more (`settlePending`) for what the leaving page wrote back.
   * - No stamp: made before sign-in; kept, and stamped if someone is here.
   */
  static claim(stores: BrowserStores, userId: string | null): ClaimOutcome {
    if (!stores.local) return "kept";
    let owner: string | null = null;
    try {
      owner = stores.local.getItem(LocalUserData.OWNER_KEY);
    } catch {
      return "kept";
    }
    if (owner !== null && owner !== userId) {
      // The caller reloads, and the leaving page can write its project back, as at sign-out.
      LocalUserData.signedOut(stores);
      if (userId !== null) LocalUserData.trySet(stores.local, LocalUserData.OWNER_KEY, userId);
      return "wiped";
    }
    if (owner === null && userId !== null) {
      LocalUserData.trySet(stores.local, LocalUserData.OWNER_KEY, userId);
      return "adopted";
    }
    return "kept";
  }

  /** The browser's stores, each null when blocked (private mode, storage disabled). */
  static browser(): BrowserStores {
    if (typeof window === "undefined") return { local: null, session: null };
    const open = (read: () => Storage): KeyValueStore | null => {
      try {
        return read();
      } catch {
        return null;
      }
    };
    return { local: open(() => window.localStorage), session: open(() => window.sessionStorage) };
  }

  private static trySet(store: KeyValueStore | null, key: string, value: string): void {
    try {
      store?.setItem(key, value);
    } catch {
      // Full or blocked storage: nothing was written, so nothing is left behind either.
    }
  }

  private static tryRemove(store: KeyValueStore | null, key: string): void {
    try {
      store?.removeItem(key);
    } catch {
      // Blocked storage has nothing to remove.
    }
  }
}
