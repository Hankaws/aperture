import { useEffect } from "react";
import { authClient, authEnabled } from "./client";
import { LocalUserData, SIGNED_IN_EVENT } from "./local-user-data";

/**
 * Keeps this browser's saved chats, bot and project with the person they
 * belong to (`LocalUserData`). Mounted once at the root, it waits for the
 * session to answer, then:
 *
 * - locks the data (without destroying it) when a session ended without this
 *   tab's Sign out, so a signed-out visitor cannot see it, and the same
 *   person signing back in gets it back;
 * - wipes it when a different person signs in, or after an explicit Sign out
 *   (the wipe itself happens in `signOut`);
 * - restores a vault when the owner signs back in;
 *
 * and reloads when any of those moved data, so nothing in memory outlives it.
 * When none did, the page is told that somebody is signed in: doing that in
 * another tab leaves this one as it is, and its editor can now save.
 *
 * A session that failed to load is not a signed-out one, so an offline reload
 * keeps everything.
 */
export function LocalUserGuard() {
  const { data, isPending, error } = authClient.useSession();
  const userId = data?.user?.id ?? null;
  useEffect(() => {
    if (!authEnabled || isPending || error) return;
    const outcome = LocalUserData.claim(LocalUserData.browser(), userId);
    if (outcome === "wiped" || outcome === "locked" || outcome === "restored")
      window.location.reload();
    else if (userId) window.dispatchEvent(new Event(SIGNED_IN_EVENT));
  }, [userId, isPending, error]);
  return null;
}
