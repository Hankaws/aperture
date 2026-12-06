import { useEffect } from "react";
import { authClient, authEnabled } from "./client";
import { LocalUserData } from "./local-user-data";

/**
 * Keeps this browser's saved chats, bot and project with the person they
 * belong to (`LocalUserData`). Mounted once at the root, it waits for the
 * session to answer, then wipes data stamped for someone else — a session that
 * ended without this tab's Sign out (expired, or signed out in another tab),
 * or a different person signed in on the same browser — and reloads, so
 * nothing in memory outlives the wipe.
 *
 * A session that failed to load is not a signed-out one, so an offline reload
 * keeps everything.
 */
export function LocalUserGuard() {
  const { data, isPending, error } = authClient.useSession();
  const userId = data?.user?.id ?? null;
  useEffect(() => {
    if (!authEnabled || isPending || error) return;
    if (LocalUserData.claim(LocalUserData.browser(), userId) === "wiped") window.location.reload();
  }, [userId, isPending, error]);
  return null;
}
