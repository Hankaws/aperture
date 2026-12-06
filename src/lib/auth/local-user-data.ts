/**
 * What this browser keeps for one person: their bot, chats, saved project and
 * everything the editor remembers about the work. All of it sits in
 * `localStorage` and `sessionStorage` under `aperture…` keys, and none of it
 * may be shown to anyone else: the next visitor on a shared computer must
 * never see it.
 *
 * The rule is "every `aperture…` key is the person's, except the few that are
 * about the device". A new key is therefore hidden by default, and keeping one
 * takes a line in `DEVICE_KEYS` — the safe way round for a key nobody thought
 * about. (There is no IndexedDB, Cache Storage or service worker in the app to
 * clear; the account's own copy of some of this lives on the server.)
 *
 * Three moments use it:
 *
 * - **Sign out** (the button) wipes, and leaves a pending marker. The page
 *   leaves for `/`, and `pagehide` handlers (the editor flushes its project
 *   then) can write the project back as the page goes; the next page load
 *   wipes again before anything reads it. Sign-out first tries to save the
 *   project to the account, while the session is still live. Some things are
 *   only in this browser (standing rules, the Composer thread and draft,
 *   secret files, a local-model address) and are discarded with the wipe.
 * - **A session that ended some other way** (expired, signed out in another
 *   tab) does not destroy the data. It is locked in a vault under the owner's
 *   id: readers see nothing, and the same person signing back in gets it
 *   back. A different person signing in wipes it, as Sign out does.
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
export type ClaimOutcome = "kept" | "adopted" | "wiped" | "locked" | "restored";

/** The vault one lock writes: the person's keys, hidden until they sign back in. */
export type LocalVault = {
  owner: string;
  local: Record<string, string>;
  session: Record<string, string>;
};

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

  /** Locked data from a session that ended without Sign out, keyed by the owner. */
  static readonly VAULT_KEY = "aperture-local-vault";

  /** True for a key the person made, so one to hide or wipe. */
  static isUserKey(key: string): boolean {
    if (!key.startsWith("aperture")) return false;
    if (
      key === LocalUserData.OWNER_KEY ||
      key === LocalUserData.WIPE_PENDING_KEY ||
      key === LocalUserData.VAULT_KEY
    )
      return false;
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

  /** Remove everything the person made, here and in this tab, including a locked vault. */
  static wipe(stores: BrowserStores): number {
    const removed = LocalUserData.wipeStore(stores.local) + LocalUserData.wipeStore(stores.session);
    LocalUserData.tryRemove(stores.local, LocalUserData.OWNER_KEY);
    LocalUserData.tryRemove(stores.local, LocalUserData.VAULT_KEY);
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
   * Run at page load when a vault is already in place: fold back any keys the
   * leaving page wrote (the editor flushes its project on `pagehide`) so they
   * stay locked, not visible. True when it moved anything.
   */
  static settleLock(stores: BrowserStores): boolean {
    const owner = LocalUserData.tryGet(stores.local, LocalUserData.OWNER_KEY);
    if (owner === null) return false;
    const vault = LocalUserData.readVault(stores.local);
    if (vault === null || vault.owner !== owner) return false;
    return LocalUserData.lock(stores, owner);
  }

  /**
   * Hide the person's live keys in the vault, so a signed-out visitor cannot
   * see them. Live keys win over what the vault already had for this owner
   * (they are newer). True when it moved anything, so a caller can reload.
   */
  static lock(stores: BrowserStores, owner: string): boolean {
    const takenLocal = LocalUserData.takeUserKeys(stores.local);
    const takenSession = LocalUserData.takeUserKeys(stores.session);
    const existing = LocalUserData.readVault(stores.local);
    const base = existing?.owner === owner ? existing : { owner, local: {}, session: {} };
    const vault: LocalVault = {
      owner,
      local: { ...base.local, ...takenLocal },
      session: { ...base.session, ...takenSession },
    };
    LocalUserData.trySet(stores.local, LocalUserData.VAULT_KEY, JSON.stringify(vault));
    LocalUserData.trySet(stores.local, LocalUserData.OWNER_KEY, owner);
    return Object.keys(takenLocal).length + Object.keys(takenSession).length > 0;
  }

  /** Put a vault back into the live keys, for the person it belongs to. True when it restored one. */
  static restore(stores: BrowserStores, owner: string): boolean {
    const vault = LocalUserData.readVault(stores.local);
    if (vault === null || vault.owner !== owner) return false;
    for (const [key, value] of Object.entries(vault.local)) LocalUserData.trySet(stores.local, key, value);
    for (const [key, value] of Object.entries(vault.session)) LocalUserData.trySet(stores.session, key, value);
    LocalUserData.tryRemove(stores.local, LocalUserData.VAULT_KEY);
    LocalUserData.trySet(stores.local, LocalUserData.OWNER_KEY, owner);
    return true;
  }

  /**
   * Reconcile the data with who the session says is here, once it has said
   * (`userId` null: signed out). Never call it while the session is loading or
   * failed to load: "unknown" is not "signed out".
   *
   * - Stamped for this person: kept, or restored from a vault if one is there.
   * - Stamped for someone else who is now signed in: wiped, and the caller
   *   should reload so nothing in memory outlives it.
   * - Stamped for a person with nobody signed in: locked into a vault, not
   *   destroyed. The caller should reload when anything was moved, so the
   *   signed-out view does not show it. The same person signing back in
   *   restores it.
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
      if (userId === null) return LocalUserData.lock(stores, owner) ? "locked" : "kept";
      LocalUserData.signedOut(stores);
      LocalUserData.trySet(stores.local, LocalUserData.OWNER_KEY, userId);
      return "wiped";
    }
    if (owner !== null && userId !== null) {
      return LocalUserData.restore(stores, userId) ? "restored" : "kept";
    }
    if (owner === null && userId !== null) {
      LocalUserData.tryRemove(stores.local, LocalUserData.VAULT_KEY);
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

  static readVault(store: KeyValueStore | null): LocalVault | null {
    const raw = LocalUserData.tryGet(store, LocalUserData.VAULT_KEY);
    if (raw === null) return null;
    try {
      const value = JSON.parse(raw) as Partial<LocalVault>;
      if (typeof value?.owner !== "string" || value.owner.length === 0) return null;
      return {
        owner: value.owner,
        local: LocalUserData.stringMap(value.local),
        session: LocalUserData.stringMap(value.session),
      };
    } catch {
      return null;
    }
  }

  private static stringMap(raw: unknown): Record<string, string> {
    if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (typeof value === "string") out[key] = value;
    }
    return out;
  }

  private static takeUserKeys(store: KeyValueStore | null): Record<string, string> {
    if (!store) return {};
    try {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (key !== null && LocalUserData.isUserKey(key)) keys.push(key);
      }
      const out: Record<string, string> = {};
      for (const key of keys) {
        const value = store.getItem(key);
        if (value !== null) out[key] = value;
        store.removeItem(key);
      }
      return out;
    } catch {
      return {};
    }
  }

  private static tryGet(store: KeyValueStore | null, key: string): string | null {
    try {
      return store?.getItem(key) ?? null;
    } catch {
      return null;
    }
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
