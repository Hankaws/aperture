import { useEffect } from "react";
import { authClient, authEnabled } from "./client";
import { DATA_GOES_EVENT, LocalUserData, SIGNED_IN_EVENT } from "./local-user-data";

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
 * Another tab that moved the data makes this one load again too: what it shows
 * is somebody's who signed out, or is not what they came back to.
 *
 * A session that failed to load is not a signed-out one, so an offline reload
 * keeps everything.
 */
export function LocalUserGuard() {
  const { data, isPending, error } = authClient.useSession();
  const userId = data?.user?.id ?? null;
  useEffect(() => {
    if (!authEnabled || isPending || error) return;
    const stores = LocalUserData.browser();
    const page = LocalUserData.pageState(stores);
    // After this page's own Sign out it is on its way elsewhere.
    if (page === "leaving") return;
    if (page === "current") {
      const goes = () => window.dispatchEvent(new Event(DATA_GOES_EVENT));
      const outcome = LocalUserData.claim(stores, userId, goes);
      if (outcome === "kept" || outcome === "adopted") {
        if (userId) window.dispatchEvent(new Event(SIGNED_IN_EVENT));
        return;
      }
    }
    window.location.reload();
  }, [userId, isPending, error]);
  useEffect(() => {
    const page = () => LocalUserData.pageState(LocalUserData.browser());
    const moved = () => {
      if (page() === "outdated") window.location.reload();
    };
    // Back to a page the browser had kept as it was: it heard nothing in the meantime.
    const back = (event: PageTransitionEvent) => {
      if (event.persisted && page() !== "current") window.location.reload();
    };
    window.addEventListener("storage", moved);
    window.addEventListener("pageshow", back);
    return () => {
      window.removeEventListener("storage", moved);
      window.removeEventListener("pageshow", back);
    };
  }, []);
  return null;
}
