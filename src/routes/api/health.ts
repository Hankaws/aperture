import { createFileRoute } from "@tanstack/react-router";
import { version } from "../../../package.json";
import type { Health } from "@/lib/health";

/**
 * Whether this deployment is whole: its database reachable, every migration it ships run there,
 * and which version and commit it is. 200 when all is well, 503 with the problems in words when
 * not. Open it after a release (AGENTS.project.md, Releasing a version); the launch smoke checks
 * it too. Says nothing secret: the migration names and the version are in the public repository.
 *
 * Embedded preview may cache for 30 seconds. Real DB health must recheck
 * the runtime gate on every request; a warm cached success cannot hide quarantine.
 */
const CACHE_MS = 30_000;
const TIMEOUT_MS = 5_000;
let cached: { at: number; status: number; body: Health } | null = null;

// The migration files this build ships; only their names are used.
const SHIPPED = Object.keys(import.meta.glob("/migrations/*.sql"));

async function appliedMigrations(): Promise<string[] | null> {
  try {
    const { getSql } = await import("@/lib/db");
    const read = (async () => {
      const sql = await getSql();
      const rows = await sql<{ name: string }>`select name from _migrations`;
      return rows.map((row) => row.name);
    })();
    const timeout = new Promise<null>((resolve) => setTimeout(() => resolve(null), TIMEOUT_MS));
    return await Promise.race([read, timeout]);
  } catch (error) {
    console.warn("[health] database check failed", error);
    return null;
  }
}

export const Route = createFileRoute("/api/health")({
  server: {
    handlers: {
      GET: async () => {
        const headers = { "cache-control": "no-store" };
        const now = Date.now();
        const { dbSource } = await import("@/lib/db");
        if (dbSource !== "pglite" || !cached || now - cached.at >= CACHE_MS) {
          const { healthReport } = await import("@/lib/health");
          const started = performance.now();
          const applied = await appliedMigrations();
          const report = healthReport({
            version,
            commit: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) || null,
            database: { source: dbSource, applied, ms: performance.now() - started },
            shipped: SHIPPED,
          });
          cached = { at: now, status: report.status, body: report.body };
        }
        return Response.json(cached.body, { status: cached.status, headers });
      },
    },
  },
});
