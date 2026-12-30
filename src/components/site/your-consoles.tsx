import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import { buttonVariants } from "@/components/ui/button-variants";
import { readAdminPage } from "@/lib/admin/page.api";
import { getTeamOrg } from "@/lib/billing/team.api";
import { cn } from "@/lib/utils";

/**
 * The ways in to the pages only some accounts can open: a company's team console, and Aperture's own
 * administration. The server says who has them, and asks again on the page itself.
 */
export function YourConsoles() {
  const [team, setTeam] = useState(false);
  const [staff, setStaff] = useState(false);

  useEffect(() => {
    let here = true;
    // One that cannot be read just now leaves the other alone. The pages say so themselves.
    void getTeamOrg()
      .then((result) => here && setTeam(result.ok && result.org !== null))
      .catch(() => undefined);
    void readAdminPage()
      .then((page) => here && setStaff(page.state === "staff"))
      .catch(() => undefined);
    return () => {
      here = false;
    };
  }, []);

  if (!team && !staff) return null;
  const link = cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-coarse:h-11");
  return (
    <nav aria-label="Your consoles" className="flex gap-2">
      {team && (
        <Link to="/team" className={link}>
          Team
        </Link>
      )}
      {staff && (
        <Link to="/admin" className={link}>
          Admin
        </Link>
      )}
    </nav>
  );
}
