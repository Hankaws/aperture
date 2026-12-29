import { createFileRoute } from "@tanstack/react-router";

/** Internal administration: see src/lib/admin/routes.server.ts. Staff only. */
export const Route = createFileRoute("/api/admin/overview")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const { AdminRoutes } = await import("@/lib/admin/routes.server");
        return AdminRoutes.overview(request);
      },
    },
  },
});
