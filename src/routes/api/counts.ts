import { createFileRoute } from "@tanstack/react-router";
import { COUNT_DAYS, dayOf, summarize, type CountRow } from "@/lib/event-counts";

/**
 * The site's counts (event-counts.ts) for the last 30 days, by event and day, with how often an
 * opened example leads on to a real check. Public: they are numbers per day and nothing else.
 * One database read per server copy a minute at most.
 */
const CACHE_MS = 60_000;
let cached: { at: number; body: unknown } | null = null;

export const Route = createFileRoute("/api/counts")({
  server: {
    handlers: {
      GET: async () => {
        const headers = { "cache-control": "no-store" };
        const now = Date.now();
        if (!cached || now - cached.at >= CACHE_MS) {
          try {
            const { getSql } = await import("@/lib/db");
            const sql = await getSql();
            const since = dayOf(now - (COUNT_DAYS - 1) * 86_400_000);
            const rows = await sql<CountRow>`
              select to_char(day, 'YYYY-MM-DD') as day, event, n from event_counts where day >= ${since}`;
            cached = { at: now, body: summarize(rows, now) };
          } catch (error) {
            console.warn("[counts] could not read", error);
            return Response.json(
              { error: "The counts could not be read just now." },
              { status: 503, headers },
            );
          }
        }
        return Response.json(cached.body, { headers });
      },
    },
  },
});
