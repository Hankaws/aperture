import { createFileRoute } from "@tanstack/react-router";
import { version } from "../../../package.json";
import { makesCopies } from "@/lib/backup/settings";
import type { Health, HealthFacts } from "@/lib/health";

/**
 * Whether this deployment is whole: its database reachable and with room, every migration it ships
 * run there, what was saved there still opened by its key, and which version and commit it is. 200
 * when all is well, 503 with the problems in words when not. Open it after a release
 * (AGENTS.project.md, Releasing a version); the launch smoke checks it too. Says nothing secret: the
 * migration names and the version are in the public repository. `visitor` says how the address of
 * whoever asks is read, without the address.
 *
 * Embedded preview may cache for 30 seconds. Real DB health must recheck
 * the runtime gate on every request; a warm cached success cannot hide quarantine.
 */
const CACHE_MS = 30_000;
const TIMEOUT_MS = 5_000;
let cached: { at: number; status: number; body: Health } | null = null;

// The migration files this build ships; only their names are used.
const SHIPPED = Object.keys(import.meta.glob("/migrations/*.sql"));

type Migrations = { applied: string[] | null; since: string | null };
const UNREACHABLE: Migrations = { applied: null, since: null };

async function readMigrations(): Promise<Migrations> {
  try {
    const { getSql } = await import("@/lib/db");
    const read = (async (): Promise<Migrations> => {
      const sql = await getSql();
      // Every column: a table made long ago may have no applied_at.
      const rows = await sql<{ name: string; applied_at?: Date | string }>`
        select * from _migrations
      `;
      const times = rows.flatMap((row) => (row.applied_at ? [+new Date(row.applied_at)] : []));
      return {
        applied: rows.map((row) => row.name),
        since: times.length > 0 ? new Date(Math.min(...times)).toISOString() : null,
      };
    })();
    const timeout = new Promise<Migrations>((resolve) =>
      setTimeout(() => resolve(UNREACHABLE), TIMEOUT_MS),
    );
    return await Promise.race([read, timeout]);
  } catch (error) {
    console.warn("[health] database check failed", error);
    return UNREACHABLE;
  }
}

type Kept = Pick<HealthFacts, "saved" | "copies" | "room">;
const NOT_LOOKED: Kept = { saved: null, copies: null, room: null };

/** Looked at once a minute at most: anybody can ask for this page, and no index gives this order. */
const KEPT_MS = 60_000;
let kept: { at: number; facts: Kept } | null = null;

/**
 * Whether this server's key opens what people saved last, when the last copy was made, and how full
 * the database is. The names are counted, never passed on.
 */
async function lookAtKept(now: number): Promise<Kept> {
  if (kept && now - kept.at < KEPT_MS) return kept.facts;
  kept = { at: now, facts: kept?.facts ?? NOT_LOOKED };
  try {
    const { getSql } = await import("@/lib/db");
    const { countOpened } = await import("@/lib/security/at-rest");
    const { lastCopy } = await import("@/lib/backup/last-copy");
    const { databaseRoom } = await import("@/lib/database-room");
    const sql = await getSql();
    const rows = await sql<{ name: string }>`
      select name from user_projects order by updated_at desc limit 20
    `;
    kept.facts = {
      saved: countOpened(rows.map((row) => row.name)),
      copies: makesCopies ? { last: await lastCopy(sql) } : null,
      room: await databaseRoom(sql).catch((error) => {
        // Not every host lets an app ask.
        console.warn("[health] the size of the database is not known", error);
        return null;
      }),
    };
  } catch (error) {
    // No reason to call the site ill: a database that is gone or half migrated is said already.
    console.warn("[health] saved projects were not looked at", error);
    kept.facts = NOT_LOOKED;
  }
  return kept.facts;
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const headers = { "cache-control": "no-store" };
        const now = Date.now();
        const { dbSource } = await import("@/lib/db");
        if (dbSource !== "pglite" || !cached || now - cached.at >= CACHE_MS) {
          const { healthReport } = await import("@/lib/health");
          const started = performance.now();
          const migrations = await readMigrations();
          const ms = performance.now() - started;
          const report = healthReport({
            version,
            commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || null,
            database: { source: dbSource, ...migrations, ms },
            ...(migrations.applied ? await lookAtKept(now) : NOT_LOOKED),
            shipped: SHIPPED,
          });
          cached = { at: now, status: report.status, body: report.body };
        }
        // About whoever asks, so never kept.
        const { hashKey } = await import("@/lib/security/secrets.server");
        const { visitorReport } = await import("@/lib/security/visitor-address");
        const visitor = visitorReport(request.headers, hashKey());
        return Response.json({ ...cached.body, visitor }, { status: cached.status, headers });
      },
    },
  },
});
