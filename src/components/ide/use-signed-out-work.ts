import { useEffect } from "react";
import { useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { LocalUserData } from "@/lib/auth/local-user-data";
import { keepSignedOutWork } from "@/lib/workspace/sync-controller";

/**
 * For the time between two sessions of the same person: says that one ended and that their project
 * comes back, and once they are here again, saves what they made in between.
 */
export function useSignedOutWork(userId: string | null) {
  const navigate = useNavigate();
  useEffect(() => {
    if (!LocalUserData.signedOutHere) return;
    LocalUserData.signedOutHere = false;
    toast("You were signed out", {
      description: "Sign in again, and your project and its conversation come back.",
      duration: 12_000,
      action: {
        label: "Sign in",
        onClick: () => void navigate({ to: "/login", search: { next: "/app" } }),
      },
    });
  }, [navigate]);
  useEffect(() => {
    if (!userId) return;
    // Every open tab loads again when they are back. The one they look at saves it, and says so.
    const keep = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", keep);
      void keepSignedOutWork(userId);
    };
    document.addEventListener("visibilitychange", keep);
    keep();
    return () => document.removeEventListener("visibilitychange", keep);
  }, [userId]);
}
