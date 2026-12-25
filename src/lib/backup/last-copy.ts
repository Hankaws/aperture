/** When the last whole copy left, kept as a number per day beside the site's other counts. */
import type { Sql } from "../db.ts";
import { dayOf } from "../event-counts.ts";

const EVENT = "backup";

export async function noteCopy(sql: Sql, now = Date.now()): Promise<void> {
  await sql`
    insert into event_counts as c (day, event, n) values (${dayOf(now)}, ${EVENT}, 1)
    on conflict (day, event) do update set n = c.n + 1`;
}

/** The UTC day of the last copy, 2026-12-25; null when none was made in the last year. */
export async function lastCopy(sql: Sql): Promise<string | null> {
  const [row] = await sql<{ day: string | null }>`
    select to_char(max(day), 'YYYY-MM-DD') as day from event_counts where event = ${EVENT}`;
  return row?.day ?? null;
}
