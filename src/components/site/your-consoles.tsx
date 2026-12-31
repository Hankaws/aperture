import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button-variants";
import { readAdminAccess } from "@/lib/admin/page.api";
import { getTeamOrg } from "@/lib/billing/team.api";
import { cn } from "@/lib/utils";

/**
 * The way in to a company's team console, for those who have one.
 * The server says who has it and asks again on the page itself.
 */
export function YourConsoles() {
  const [team, setTeam] = useState(false);

  useEffect(() => {
    let here = true;
    void getTeamOrg()
      .then((result) => here && setTeam(result.ok && result.org !== null))
      .catch(() => undefined);
    return () => {
      here = false;
    };
  }, []);

  if (!team) return null;
  const link = cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:h-11");
  return (
    <nav aria-label="Your consoles" className="flex gap-2">
      <Link to="/team" className={link}>
        Team
      </Link>
    </nav>
  );
}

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
