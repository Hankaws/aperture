import { createFileRoute } from "@tanstack/react-router";
import { version } from "../../../package.json";
import { BACKUP_KEY, BACKUP_REPOSITORY, makesCopies } from "@/lib/backup/settings";

const headers = { "cache-control": "no-store" };
const no = (status: number, error: string) => Response.json({ error }, { status, headers });

/**
 * A copy of the database for the nightly workflow in the owner's private repository
 * (docs/backup.md): locked with a key this server does not have, and only for that repository.
 */
export const Route = createFileRoute("/api/backup")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (!makesCopies) return no(404, "This site makes no copies. Set it up first.");
        const { refuseCaller } = await import("@/lib/backup/caller");
        const refused = await refuseCaller(request.headers.get("authorization"), BACKUP_REPOSITORY);
        if (refused) return no(refused.status, refused.error);
        const { canLock } = await import("@/lib/backup/lock");
        if (!canLock(BACKUP_KEY))
          return no(500, "This site's key for locking a copy is no such key.");

        const { withRuntimeHttpGate } = await import("@/lib/runtime-database");
        const { assertRuntimeDatabaseAvailable, getSql, ownConnection } = await import("@/lib/db");
        return withRuntimeHttpGate(assertRuntimeDatabaseAvailable, async () => {
          const { withinLimit } = await import("@/lib/security/rate-limit");
          if (!(await withinLimit("backup", 3, 600_000)))
            return no(429, "Three copies in ten minutes are enough. Try again later.");
          const { sentCopy } = await import("@/lib/backup/send.server");
          const { noteCopy } = await import("@/lib/backup/last-copy");
          const about = { version, site: new URL(request.url).origin, key: BACKUP_KEY };
          const copy = await sentCopy(ownConnection, about, () =>
            getSql()
              .then(noteCopy)
              .catch((error) => console.warn("[backup] the copy was sent, but not noted", error)),
          );
          return new Response(copy, {
            headers: { ...headers, "content-type": "application/octet-stream" },
          });
        });
      },
    },
  },
});
