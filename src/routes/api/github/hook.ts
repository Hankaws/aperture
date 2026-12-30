import { createFileRoute } from "@tanstack/react-router";

/** Where GitHub says that a pull request has new code (`lib/github/hosted-check.server.ts`). */
export const Route = createFileRoute("/api/github/hook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { withRuntimeHttpGate } = await import("@/lib/runtime-database");
        const { assertRuntimeDatabaseAvailable } = await import("@/lib/db");
        return withRuntimeHttpGate(assertRuntimeDatabaseAvailable, async () => {
          const { handleHook, hostedDeps } = await import("@/lib/github/hosted-check.server");
          const { keepAlive } = await import("@/lib/jobs/keep-alive.server");
          return handleHook(await hostedDeps(), request, keepAlive);
        });
      },
    },
  },
});
