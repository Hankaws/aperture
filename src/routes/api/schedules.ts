import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/schedules")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const secret = process.env.APERTURE_SCHEDULE_SECRET;
        if (!secret || secret.length < 32) return new Response(null, { status: 503 });
        const { timingSafeEqual } = await import("node:crypto");
        const expected = new TextEncoder().encode("Bearer " + secret);
        const supplied = new TextEncoder().encode(request.headers.get("authorization") ?? "");
        if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied))
          return new Response(null, { status: 401 });
        const { withRuntimeHttpGate } = await import("@/lib/runtime-database");
        const { assertRuntimeDatabaseAvailable } = await import("@/lib/db");
        return withRuntimeHttpGate(assertRuntimeDatabaseAvailable, async () => {
          const { tickSchedules } = await import("@/lib/jobs/scheduler.server");
          return Response.json(await tickSchedules(), { headers: { "Cache-Control": "no-store" } });
        });
      },
    },
  },
});
