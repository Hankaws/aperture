/**
 * Projects somebody made in this browser while they were signed out. `LocalUserData` sets one aside
 * when that person's own project comes back in its place. Here it becomes a project of its own in
 * their account, as a visitor's does when they sign in for the first time: its files do, not its
 * conversation.
 */
import { LocalUserData, type KeyValueStore } from "../auth/local-user-data.ts";
import { PROJECT_GONE } from "../projects/limits.ts";
import type { ProjectSummary, ProjectWorkspaceSaveResult } from "../projects/types.ts";
import { validFiles } from "./persist.ts";
import { whyNotCreated } from "./sync-engine.ts";
import { checkSyncLimits, isDisposable, keepSecrets, withoutSecrets } from "./sync.ts";

type Ports = {
  store: KeyValueStore;
  demoHash: string;
  create: (name: string) => Promise<ProjectSummary>;
  save: (data: {
    projectId: string;
    files: Record<string, string>;
    baseRevision: number;
  }) => Promise<ProjectWorkspaceSaveResult>;
};

/** What became of one: a project in the account, or turned down for a reason the person can act on. */
export type SignedOutWork = { name: string } & (
  { projectId: string; lostSecrets: boolean } | { refused: string }
);

function read(raw: string | null) {
  try {
    const saved = JSON.parse(raw ?? "") as Record<string, unknown>;
    const files = validFiles(saved.files);
    const name = typeof saved.name === "string" && saved.name.trim() ? saved.name : "My project";
    const projectId = typeof saved.projectId === "string" ? saved.projectId : null;
    return files && { saved, files, name, projectId };
  } catch {
    return null;
  }
}

/**
 * Saves each of them, and removes the browser's copy of those the account has. One that is only the
 * untouched demo goes without a word. After a lost connection it stays, and the next call tries again.
 */
export async function saveSignedOutWork(ports: Ports): Promise<SignedOutWork[]> {
  const { store, demoHash, create, save } = ports;
  const keys = Array.from({ length: store.length }, (_, i) => store.key(i) ?? "");
  const done: SignedOutWork[] = [];
  for (const key of keys.filter((key) => key.startsWith(LocalUserData.SET_ASIDE_PREFIX))) {
    const work = read(store.getItem(key));
    const files = withoutSecrets(work?.files ?? {});
    if (!work || isDisposable({ ...work, files, revision: null, syncedHash: null }, demoHash)) {
      store.removeItem(key);
      continue;
    }
    const { name } = work;
    const limit = checkSyncLimits(files);
    if (limit) {
      done.push({ name, refused: limit.error });
      continue;
    }
    try {
      const projectId = work.projectId ?? (await create(name)).id;
      // Noted before the save: should its answer get lost, the next try goes to the same project.
      store.setItem(key, JSON.stringify({ ...work.saved, projectId }));
      const saved = await save({ projectId, files, baseRevision: 1 });
      // Only such an earlier try can have written to it already.
      const kept = saved.ok || "conflict" in saved;
      if (kept || saved.error === PROJECT_GONE) store.removeItem(key);
      if (kept)
        done.push({
          name,
          projectId,
          lostSecrets: Object.keys(keepSecrets(work.files)).length > 0,
        });
      else if (saved.error !== PROJECT_GONE) done.push({ name, refused: saved.error });
    } catch (error) {
      const refused = whyNotCreated(error);
      if (refused) done.push({ name, refused });
    }
  }
  return done;
}
