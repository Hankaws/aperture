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
 * - **Sign out** (the button) wipes, and leaves a pending marker: whatever the
 *   leaving page still writes, the next page load wipes again before anything
 *   reads it. Sign-out first tries to save the project to the account, while
 *   the session is still live, and asks when the account does not have all of
 *   it. Some things are only in this browser (standing rules, the Composer
 *   thread and draft, secret files, a local-model address) and are discarded
 *   with the wipe.
 * - **A session that ended some other way** (it ran out, or was ended from
 *   another device) does not destroy the data. It is locked in a vault under
 *   the owner's id: readers see nothing, and the same person signing back in
 *   gets it back. A different person signing in removes it, as Sign out does.
 *   Secret files (the same paths the account save strips) and leftover
 *   credentials such as a GitHub token are not put in the vault: they are
 *   removed when the session ends.
 * - **Sign-in** stamps the data with the person's id. Data made before any
 *   sign-in has no stamp and is adopted, which is how a visitor's first
 *   project moves into their new account. While a vault waits, what is made
 *   signed out is a visitor's as well: it never goes into the vault. When the
 *   vault's owner comes back it is set aside, for the editor to save as a
 *   project of its own (`signed-out-work.ts`).
 *
 * The page that read the data still holds it in memory after such a moment,
 * and so does every other tab. Each of them therefore begins a new turn: a page
 * from before may not write the project any more (`pageState`), and the other
 * tabs load again (`LocalUserGuard`).
 *
 * Imported by tests under bare node, so: relative `.ts` imports only, no
 * parameter properties, and storage passed in rather than read from `window`.
 */

import { isSecretPath } from "../security/redact.ts";
import { withoutSecrets } from "../workspace/sync.ts";

/** The slice of `Storage` this module uses, so a test can pass a Map-backed one. */
export type KeyValueStore = Pick<Storage, "length" | "key" | "getItem" | "setItem" | "removeItem">;

/**
 * The browser's two stores; either is null when storage is blocked. With
 * `perTab` each tab signs in for itself (Grok's live preview), so what one of
 * them does with the data says nothing to the others.
 */
export type BrowserStores = {
  local: KeyValueStore | null;
  session: KeyValueStore | null;
  perTab?: boolean;
};

/** Sent on the page once somebody is signed in, and what this browser holds is theirs. */
export const SIGNED_IN_EVENT = "aperture-signed-in";

/** Sent on the page just before its data goes: an editor writes its last edits, which go along. */
export const DATA_GOES_EVENT = "aperture-data-goes";

/** What `claim` did with the data that was there. */
export type ClaimOutcome = "kept" | "adopted" | "wiped" | "locked" | "restored";

/** The vault one lock writes: the person's keys, hidden until they sign back in. */
export type LocalVault = {
  owner: string;
  local: Record<string, string>;
  session: Record<string, string>;
};

/** A project saved to an account names it. Read from the text, which can be megabytes long. */
const isSaved = (project: string) => project.includes('"projectId":"');

/** Which opening of a project this copy is of: the editor gives each its own ID. */
const openingOf = (project: string) => /"workspaceInstanceId":"([^"]+)"/.exec(project)?.[1];

/** The saved project without its undo history, as the editor saves it when room is short. */
function withoutHistory(project: string): string {
  const rest = JSON.parse(project) as Record<string, unknown>;
  for (const key of ["checkpoints", "commits", "copies"]) delete rest[key];
  return JSON.stringify(rest);
}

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

  /** A new value whenever the data is locked, given back or wiped. */
  static readonly TURN_KEY = "aperture-local-turn";

  /** Set at sign-out; the next page load wipes again, then clears it. */
  static readonly WIPE_PENDING_KEY = "aperture-wipe-pending";

  /** Locked data from a session that ended without Sign out, keyed by the owner. */
  static readonly VAULT_KEY = "aperture-local-vault";

  /** The saved project, which can hold secret files that must not go in the vault. */
  static readonly WORKSPACE_KEY = "aperture-workspace-v2";

  /** Projects made while signed out, kept when the person's own came back in their place. */
  static readonly SET_ASIDE_PREFIX = "aperture-set-aside:";

  /** Projects open in other tabs, kept when a tab with another one saved (`tab-projects.ts`). */
  static readonly OTHER_TAB_PREFIX = "aperture-other-tab:";

  /** Projects that another one was opened in place of (`tab-projects.ts`). */
  static readonly EARLIER_PREFIX = "aperture-earlier:";

  /**
   * Credentials that must not be locked into the vault when a session ends.
   * They are dropped from this browser instead. The leftover GitHub token is
   * the only one: it was a secret, and nothing writes it any more (the live
   * token is on the account). The local-model key is only a loopback address
   * and a model name, with no password, so it is not in this list.
   */
  static readonly CREDENTIAL_KEYS: ReadonlySet<string> = new Set(["aperture-github-token"]);

  /** True for a key the person made, so one to hide or wipe. */
  static isUserKey(key: string): boolean {
    if (!key.startsWith("aperture")) return false;
    if (
      key === LocalUserData.OWNER_KEY ||
      key === LocalUserData.TURN_KEY ||
      key === LocalUserData.WIPE_PENDING_KEY ||
      key === LocalUserData.VAULT_KEY
    )
      return false;
    if (LocalUserData.DEVICE_KEYS.has(key)) return false;
    return !LocalUserData.DEVICE_PREFIXES.some((prefix) => key.startsWith(prefix));
  }

  /** The turn this page read the data in; undefined once it moved the data itself. */
  private static pageTurn: string | null | undefined = null;

  /**
   * True when this tab showed somebody whose session has ended, and whose data
   * waits in the vault. Known from `open` on, so the editor can say so.
   */
  static signedOutHere = false;

  /** Run at page load, before anything reads the data: settles what the last page left. */
  static open(stores: BrowserStores): void {
    LocalUserData.settlePending(stores);
    LocalUserData.settleLock(stores);
    LocalUserData.signedOutHere = LocalUserData.settleTab(stores);
    LocalUserData.pageTurn = LocalUserData.tryGet(stores.local, LocalUserData.TURN_KEY);
  }

  /**
   * Whether the data is still what this page read. Once it is not, what the
   * page holds in memory is of somebody who is gone, or from before they came
   * back: it must not be written any more, and the page has to go.
   *
   * - `leaving`: this page moved the data itself, and is on its way out.
   * - `outdated`: another tab did.
   */
  static pageState(stores: BrowserStores): "current" | "leaving" | "outdated" {
    if (LocalUserData.pageTurn === undefined) return "leaving";
    const turn = LocalUserData.tryGet(stores.local, LocalUserData.TURN_KEY);
    return turn === null || turn === LocalUserData.pageTurn ? "current" : "outdated";
  }

  private static newTurn(stores: BrowserStores): void {
    LocalUserData.pageTurn = undefined;
    if (!stores.perTab)
      LocalUserData.trySet(stores.local, LocalUserData.TURN_KEY, `${Date.now()}.${Math.random()}`);
  }

  /** Whether the live keys are this person's. */
  static isOf(stores: BrowserStores, userId: string): boolean {
    return LocalUserData.tryGet(stores.local, LocalUserData.OWNER_KEY) === userId;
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
    LocalUserData.tryRemove(stores.session, LocalUserData.OWNER_KEY);
    LocalUserData.tryRemove(stores.local, LocalUserData.VAULT_KEY);
    return removed;
  }

  /** The person signed out: wipe, and have the next page load wipe again. */
  static signedOut(stores: BrowserStores): number {
    const removed = LocalUserData.wipe(stores);
    LocalUserData.trySet(stores.local, LocalUserData.WIPE_PENDING_KEY, "1");
    LocalUserData.newTurn(stores);
    return removed;
  }

  /**
   * Run at page load, before anything reads the data: finish a sign-out whose
   * page wrote some of it back while leaving. True when it wiped.
   */
  static settlePending(stores: BrowserStores): boolean {
    if (!stores.local) return false;
    let pending: string | null;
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
   * Hide the person's live keys in the vault, so a signed-out visitor cannot
   * see them. Live keys win over what the vault already had for this owner
   * (they are newer). True when it moved anything, so a caller can reload.
   */
  static lock(stores: BrowserStores, owner: string): boolean {
    const local = LocalUserData.takeUserKeys(stores.local);
    const session = LocalUserData.takeUserKeys(stores.session);
    const existing = LocalUserData.readVault(stores.local);
    const vault = existing?.owner === owner ? existing : { owner, local: {}, session: {} };
    LocalUserData.putAway(stores, vault, local, session);
    LocalUserData.trySet(stores.local, LocalUserData.OWNER_KEY, owner);
    const moved = Object.keys(local).length + Object.keys(session).length > 0;
    if (moved) {
      LocalUserData.trySet(stores.session, LocalUserData.OWNER_KEY, owner);
      LocalUserData.newTurn(stores);
    }
    return moved;
  }

  /**
   * Run at page load. After a lock it folds what the leaving page still wrote
   * into the vault, and takes the stamp away: from then on the live keys are
   * those of whoever uses this browser signed out, and stay where they are.
   * Only a project saved to an account does not: a visitor has none, so a tab
   * that still showed the locked person wrote it. True when it moved anything.
   */
  static settleLock(stores: BrowserStores): boolean {
    const owner = LocalUserData.tryGet(stores.local, LocalUserData.OWNER_KEY);
    const live = LocalUserData.tryGet(stores.local, LocalUserData.WORKSPACE_KEY);
    const saved = live !== null && isSaved(live);
    if (owner === null && !saved) return false;
    const vault = LocalUserData.readVault(stores.local);
    if (vault === null || (owner !== null && vault.owner !== owner)) return false;

    const local = owner === null ? {} : LocalUserData.takeUserKeys(stores.local);
    const session = owner === null ? {} : LocalUserData.takeUserKeys(stores.session);
    const kept = vault.local[LocalUserData.WORKSPACE_KEY];
    const theirs = live !== null && (kept === undefined || openingOf(live) === openingOf(kept));
    LocalUserData.tryRemove(stores.local, LocalUserData.WORKSPACE_KEY);
    delete local[LocalUserData.WORKSPACE_KEY];
    if (theirs) local[LocalUserData.WORKSPACE_KEY] = live;
    LocalUserData.putAway(stores, vault, local, session);
    if (live !== null && !theirs && !saved)
      LocalUserData.trySet(stores.local, LocalUserData.WORKSPACE_KEY, live);
    LocalUserData.tryRemove(stores.local, LocalUserData.OWNER_KEY);
    return Object.keys(local).length + Object.keys(session).length > 0;
  }

  /**
   * Run at page load: this tab's own keys (the Composer draft) are of the
   * person it last showed. If that session has ended since, in another tab or
   * while this one was closed, they go into the vault too, or with nothing
   * there away. True when that person's data waits in the vault.
   */
  static settleTab(stores: BrowserStores): boolean {
    const shown = LocalUserData.tryGet(stores.session, LocalUserData.OWNER_KEY);
    if (shown === null || shown === LocalUserData.tryGet(stores.local, LocalUserData.OWNER_KEY))
      return false;
    const left = LocalUserData.takeUserKeys(stores.session);
    LocalUserData.tryRemove(stores.session, LocalUserData.OWNER_KEY);
    const vault = LocalUserData.readVault(stores.local);
    if (vault?.owner !== shown) return false;
    if (Object.keys(left).length > 0)
      LocalUserData.putAway(stores, vault, {}, { ...left, ...vault.session });
    return true;
  }

  /** Adds these keys to the vault; they win over what it had, as they are newer. */
  private static putAway(
    stores: BrowserStores,
    vault: LocalVault,
    local: Record<string, string>,
    session: Record<string, string>,
  ): void {
    // Sanitize the merged map, including anything already in the vault, so a
    // lock written before this rule cannot keep secrets around.
    const next: LocalVault = {
      owner: vault.owner,
      local: LocalUserData.withoutCredentials({ ...vault.local, ...local }),
      session: LocalUserData.withoutCredentials({ ...vault.session, ...session }),
    };
    const write = (value: LocalVault) =>
      LocalUserData.trySet(stores.local, LocalUserData.VAULT_KEY, JSON.stringify(value));
    if (write(next)) return;
    // No room for all of it: earlier projects stay out first, then those of other tabs.
    for (const prefix of [LocalUserData.EARLIER_PREFIX, LocalUserData.OTHER_TAB_PREFIX]) {
      next.local = Object.fromEntries(
        Object.entries(next.local).filter(([key]) => !key.startsWith(prefix)),
      );
      if (write(next)) return;
    }
    // Then the project goes in without its undo history, or stays out.
    const { [LocalUserData.WORKSPACE_KEY]: project, ...rest } = next.local;
    if (project !== undefined) {
      const lighter = { ...rest, [LocalUserData.WORKSPACE_KEY]: withoutHistory(project) };
      if (write({ ...next, local: lighter })) return;
    }
    write({ ...next, local: rest });
  }

  private static isProject(key: string): boolean {
    return (
      key === LocalUserData.WORKSPACE_KEY ||
      key.startsWith(LocalUserData.SET_ASIDE_PREFIX) ||
      key.startsWith(LocalUserData.OTHER_TAB_PREFIX) ||
      key.startsWith(LocalUserData.EARLIER_PREFIX)
    );
  }

  /**
   * Drop leftover credentials and secret files from a map that is about to go
   * in the vault. Secret paths are the same ones `withoutSecrets` strips before
   * a project is saved to the account.
   */
  static withoutCredentials(values: Record<string, string>): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(values)) {
      if (LocalUserData.CREDENTIAL_KEYS.has(key)) continue;
      if (LocalUserData.isProject(key)) {
        const cleaned = LocalUserData.workspaceWithoutSecrets(value);
        if (cleaned !== null) out[key] = cleaned;
        continue;
      }
      out[key] = value;
    }
    return out;
  }

  /**
   * The project as the vault may keep it: secret-file paths removed from the
   * file map and from checkpoint / commit snapshots and pending edits. Null
   * when the value is not JSON, so a blob we cannot inspect is not locked.
   */
  static workspaceWithoutSecrets(raw: string): string | null {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
      const workspace = parsed as Record<string, unknown>;
      if (LocalUserData.isFileMap(workspace.files)) {
        workspace.files = withoutSecrets(workspace.files);
      }
      if (Array.isArray(workspace.checkpoints)) {
        workspace.checkpoints = workspace.checkpoints.map((row) =>
          LocalUserData.stripSnapshot(row),
        );
      }
      if (Array.isArray(workspace.commits)) {
        workspace.commits = workspace.commits.map((row) => LocalUserData.stripSnapshot(row));
      }
      if (Array.isArray(workspace.messages)) {
        workspace.messages = workspace.messages.map((row) => LocalUserData.stripSecretEdits(row));
      }
      return JSON.stringify(workspace);
    } catch {
      return null;
    }
  }

  /**
   * Put a vault back into the live keys, for the person it belongs to. The
   * project a visitor left open in the meantime is set aside. True when it
   * restored one.
   */
  static restore(stores: BrowserStores, owner: string): boolean {
    const vault = LocalUserData.readVault(stores.local);
    if (vault === null || vault.owner !== owner) return false;
    const meantime = LocalUserData.tryGet(stores.local, LocalUserData.WORKSPACE_KEY);
    // Away first: this browser may have no room for a large project twice.
    LocalUserData.tryRemove(stores.local, LocalUserData.VAULT_KEY);
    if (meantime !== null && vault.local[LocalUserData.WORKSPACE_KEY] !== undefined) {
      LocalUserData.tryRemove(stores.local, LocalUserData.WORKSPACE_KEY);
      LocalUserData.trySet(
        stores.local,
        `${LocalUserData.SET_ASIDE_PREFIX}${Date.now()}`,
        meantime,
      );
    }
    for (const [key, value] of Object.entries(vault.local))
      LocalUserData.trySet(stores.local, key, value);
    for (const [key, value] of Object.entries(vault.session))
      LocalUserData.trySet(stores.session, key, value);
    LocalUserData.trySet(stores.local, LocalUserData.OWNER_KEY, owner);
    LocalUserData.newTurn(stores);
    return true;
  }

  /**
   * Reconcile the data with who the session says is here, once it has said
   * (`userId` null: signed out). Never call it while the session is loading or
   * failed to load: "unknown" is not "signed out". `goes` is called right
   * before anything is locked, given back or wiped. The caller should reload
   * after each of the three, so nothing in memory outlives it.
   *
   * - A vault of this person's: given back.
   * - Stamped for this person: kept.
   * - Stamped for someone else who is now signed in: wiped.
   * - Stamped for a person with nobody signed in: locked into a vault, not
   *   destroyed. The same person signing back in gets it back.
   * - No stamp: made signed out; kept, and stamped if someone is here. A vault
   *   of somebody else's goes then.
   */
  static claim(
    stores: BrowserStores,
    userId: string | null,
    goes: () => void = () => {},
  ): ClaimOutcome {
    if (!stores.local) return "kept";
    let owner: string | null;
    try {
      owner = stores.local.getItem(LocalUserData.OWNER_KEY);
    } catch {
      return "kept";
    }
    if (userId === null) {
      if (owner === null) return "kept";
      goes();
      return LocalUserData.lock(stores, owner) ? "locked" : "kept";
    }
    let outcome: ClaimOutcome = owner === null ? "adopted" : "kept";
    if (owner !== null && owner !== userId) {
      LocalUserData.signedOut(stores);
      outcome = "wiped";
    } else if (LocalUserData.readVault(stores.local)?.owner === userId) {
      goes();
      LocalUserData.restore(stores, userId);
      outcome = "restored";
    }
    LocalUserData.tryRemove(stores.local, LocalUserData.VAULT_KEY);
    LocalUserData.trySet(stores.local, LocalUserData.OWNER_KEY, userId);
    LocalUserData.trySet(stores.session, LocalUserData.OWNER_KEY, userId);
    return outcome;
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
    return {
      local: open(() => window.localStorage),
      session: open(() => window.sessionStorage),
      perTab: window.location.hostname.endsWith(".grok-sandbox.com"),
    };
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

  private static isFileMap(value: unknown): value is Record<string, string> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  private static stripSecretPaths(map: unknown): Record<string, unknown> | unknown {
    if (!LocalUserData.isFileMap(map)) return map;
    const out: Record<string, unknown> = {};
    for (const [path, value] of Object.entries(map)) {
      if (!isSecretPath(path)) out[path] = value;
    }
    return out;
  }

  private static stripSnapshot(row: unknown): unknown {
    if (row === null || typeof row !== "object" || Array.isArray(row)) return row;
    const snapshot = row as Record<string, unknown>;
    if (!("before" in snapshot)) return row;
    return {
      ...snapshot,
      before: LocalUserData.stripSecretPaths(snapshot.before),
      ...("left" in snapshot ? { left: LocalUserData.stripSecretPaths(snapshot.left) } : {}),
    };
  }

  private static stripSecretEdits(row: unknown): unknown {
    if (row === null || typeof row !== "object" || Array.isArray(row)) return row;
    const message = row as Record<string, unknown>;
    if (!Array.isArray(message.edits)) return row;
    return {
      ...message,
      edits: message.edits.map((edit) => {
        if (edit === null || typeof edit !== "object" || Array.isArray(edit)) return edit;
        const next = edit as Record<string, unknown>;
        if (typeof next.path === "string" && isSecretPath(next.path)) {
          return { ...next, oldText: "", newText: "", trimmed: true };
        }
        return edit;
      }),
    };
  }

  private static tryGet(store: KeyValueStore | null, key: string): string | null {
    try {
      return store?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  /** False when the store is full or blocked: nothing was written, so nothing is left behind either. */
  private static trySet(store: KeyValueStore | null, key: string, value: string): boolean {
    try {
      store?.setItem(key, value);
      return store !== null;
    } catch {
      return false;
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
