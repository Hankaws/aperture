import { createFileRoute } from "@tanstack/react-router";
import { BACKUP_KEY } from "@/lib/backup/settings";
import { siteClosed } from "@/lib/site-closed";

/** Bytes. scripts/backup.ts packs about 3 MB of rows into a step, and no row is above 4 MB. */
const MAX_STEP = 8_000_000;

const say = (body: object, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });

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
        const { readBytes } = await import("@/lib/security/read-capped");
        const step = await readBytes(request, MAX_STEP);
        if (!step) return say({ error: "This is more than one step of a copy." }, 413);
        const { takeStep } = await import("@/lib/backup/step");
        const { inTransaction } = await import("@/lib/db");
        const { status, body } = await takeStep(step, inTransaction);
        return say(body, status);
      },
    },
  },
});
