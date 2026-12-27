import { createFileRoute } from "@tanstack/react-router";
import { auth, normalizeAuthCallback, SESSION_COOKIES } from "@/lib/auth/server";
import { withoutStaleSession } from "@/lib/auth/session-revocation";
import { assertRuntimeDatabaseAvailable, getSql } from "@/lib/db";
import { withRuntimeHttpGate } from "@/lib/runtime-database";

const handle = (request: Request) =>
  withRuntimeHttpGate(assertRuntimeDatabaseAvailable, async () =>
    auth.handler(await withoutStaleSession(await getSql(), request, SESSION_COOKIES)),
  );

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(normalizeAuthCallback(request)),
      POST: ({ request }) => handle(request),
    },
  },
});
