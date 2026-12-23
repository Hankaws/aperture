import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";

export const readFounderDashboard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { founderAllowed, founderSnapshot } = await import("./founder.server");
    if (
      !founderAllowed(
        context.userId,
        process.env.APERTURE_FOUNDER_USER_ID,
        process.env.VITE_AUTH_ENABLED,
      )
    )
      return null;
    const { getSql } = await import("@/lib/db");
    try {
      const db = await getSql();
      const { founderHistory } = await import("./founder-history.server");
      const snapshot = await founderSnapshot(db);
      const history = await founderHistory(db).catch(() => null);
      return { snapshot: { ...snapshot, history } };
    } catch {
      return { snapshot: null };
    }
  });
