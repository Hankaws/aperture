import { createFileRoute } from "@tanstack/react-router";

/**
 * Internal staff roles: POST assigns or changes a role, DELETE revokes it,
 * both by user email. Owner and admin staff only; see src/lib/admin.
 */
async function handle({ request }: { request: Request }) {
  const { AdminRoutes } = await import("@/lib/admin/routes.server");
  return AdminRoutes.changeRole(request);
}

export const Route = createFileRoute("/api/admin/roles")({
  server: {
    handlers: {
      POST: handle,
      DELETE: handle,
    },
  },
});
