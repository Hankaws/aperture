import { createFileRoute } from "@tanstack/react-router";
import { auth } from "@/lib/auth/server";
import { assertRuntimeDatabaseAvailable } from "@/lib/db";
import { withRuntimeHttpGate } from "@/lib/runtime-database";

const handle = (request: Request) =>
  withRuntimeHttpGate(assertRuntimeDatabaseAvailable, () => auth.handler(request));

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      POST: ({ request }) => handle(request),
    },
  },
});
