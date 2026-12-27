import { createFileRoute } from "@tanstack/react-router";
import { grokCallback } from "@/lib/auth/grok-callback";
import { auth, SESSION_COOKIES } from "@/lib/auth/server";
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
      GET: ({ request }) => handle(grokCallback(request)),
      POST: ({ request }) => handle(request),
    },
  },
});
