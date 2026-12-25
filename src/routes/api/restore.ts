import { createFileRoute } from "@tanstack/react-router";
import type { CopyHead, CopyRow } from "@/lib/backup/copy";
import { BACKUP_KEY } from "@/lib/backup/settings";
import { siteClosed } from "@/lib/site-closed";

const headers = { "cache-control": "no-store" };
const say = (body: object, status = 200) => Response.json(body, { status, headers });

/** The first line of a step says what to do. The rows of a copy follow it, one a line. */
export type RestoreStep =
  { do: "start"; head: CopyHead; replace?: number } | { do: "rows"; copy: string } | { do: "end" };

/** Unpacked, a step stays far below this: scripts/backup.ts sends a few megabytes at a time. */
const MAX_UNPACKED = 256 * 1024 * 1024;

const notWaiting = () =>
  siteClosed() === "restore"
    ? null
    : say({ error: "This site is not waiting for a copy. Close it for one first." }, 404);

/**
 * Puts a copy of the database back, step by step (docs/backup.md). It exists only while the site
 * is closed for that, by a published change of its code, and only for whoever has the secret half
 * of the key the copies are locked with.
 */
export const Route = createFileRoute("/api/restore")({
  server: {
    handlers: {
      /** The pass, locked. It is of no use to anybody who cannot open a copy. */
      GET: async () => {
        const closed = notWaiting();
        if (closed) return closed;
        const { canLock, lockText } = await import("@/lib/backup/lock");
        if (!canLock(BACKUP_KEY))
          return say({ error: "This site has no key for copies, so it cannot take one." }, 500);
        const { newPass } = await import("@/lib/backup/pass");
        const locked = await lockText(newPass(), BACKUP_KEY);
        return say({ pass: Buffer.from(locked).toString("base64") });
      },
      POST: async ({ request }) => {
        const closed = notWaiting();
        if (closed) return closed;
        const { passHolds } = await import("@/lib/backup/pass");
        if (!passHolds(request.headers.get("authorization")))
          return say({ error: "This is not the pass for this site, or it has run out." }, 401);

        const { gunzipSync } = await import("node:zlib");
        const { CannotRestore, endRestore, putRows, startRestore } =
          await import("@/lib/backup/restore");
        const { inTransaction } = await import("@/lib/db");
        try {
          const packed = Buffer.from(await request.arrayBuffer());
          const text = gunzipSync(packed, { maxOutputLength: MAX_UNPACKED }).toString();
          const [first, ...rows] = text.split("\n").filter(Boolean);
          const step = JSON.parse(first!) as RestoreStep;
          if (step.do === "start")
            return say(
              await inTransaction((query) => startRestore(query, step.head, step.replace)),
            );
          if (step.do === "rows") {
            const copied = rows.map((row) => JSON.parse(row) as CopyRow);
            const now = new Date().toISOString();
            await inTransaction((query) => putRows(query, step.copy, copied, now));
            return say({ put: copied.length });
          }
          return say({ rows: await inTransaction(endRestore) });
        } catch (error) {
          if (error instanceof CannotRestore) return say({ error: error.message }, 409);
          console.error("[backup] a step of putting a copy back failed", error);
          const why = error instanceof Error ? error.message : String(error);
          return say({ error: `This step failed, and nothing of it was kept: ${why}` }, 500);
        }
      },
    },
  },
});
