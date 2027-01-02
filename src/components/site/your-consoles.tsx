import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { readAdminAccess } from "@/lib/admin/page.api";

/** A navigation hint only: /admin and its API still authorize every request. */
export function SettingsAdminLink({ userId }: { userId: string }) {
  const [staffId, setStaffId] = useState<string | null>(null);

  useEffect(() => {
    let here = true;
    void readAdminAccess()
      .then((id) => here && setStaffId(id))
      .catch(() => here && setStaffId(null));
    return () => {
      here = false;
    };
  }, [userId]);

  // The server identifies the caller, so even a response from an older session cannot expose the
  // link for someone else. The parent also remounts this check when the account changes.
  if (staffId !== userId) return null;
  return (
    <Link
      to="/admin"
      preload={false}
      className="flex h-11 shrink-0 items-center justify-center rounded-md px-3 text-sm whitespace-nowrap text-muted hover:text-fg"
    >
      Admin
    </Link>
  );
}
