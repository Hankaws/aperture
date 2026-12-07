/**
 * The rate-limit count every server copy shares, in the database. Each key has
 * a row per fixed window; a call is let through when this window's count plus
 * the part of the last window still inside a sliding minute is under the
 * limit. Refused calls are not counted, so they do not lengthen the wait.
 *
 * Kept apart from rate-limit.ts, which the browser also loads, and reaching
 * the database only through a dynamic import, so tests can hand `countWith`
 * any Postgres (PGLite in memory) without loading the app's.
 */
/** The part of the app's `Sql` this needs; PGLite in tests gives the same. */
type Query = { query(text: string, params?: unknown[]): Promise<unknown[]> };

/** Rows older than this are deleted: past two of the longest window a limit uses (ten minutes). */
export const KEEP_MS = 30 * 60_000;
/** How often one server copy deletes old rows. */
const PRUNE_EVERY_MS = 5 * 60_000;

// $1 key, $2 this window's start, $3 limit, $4 window length, $5 weight of the last window.
const COUNT = `
insert into rate_limit_counts as c (key, window_start, hits)
select $1, $2::bigint, 1
where coalesce(
  (select p.hits from rate_limit_counts p where p.key = $1 and p.window_start = $2::bigint - $4::bigint), 0
) * $5::float8 < $3::int
on conflict (key, window_start) do update set hits = c.hits + 1
where c.hits + coalesce(
  (select p.hits from rate_limit_counts p where p.key = $1 and p.window_start = $2::bigint - $4::bigint), 0
) * $5::float8 < $3::int
returning hits`;

let prunedAt = 0;

/** Counts one call for `key` in `sql`; false when `max` calls already happened within a sliding `windowMs`. */
export async function countWith(
  sql: Query,
  key: string,
  max: number,
  windowMs: number,
  now: number,
): Promise<boolean> {
  const windowStart = Math.floor(now / windowMs) * windowMs;
  const lastWeight = 1 - (now - windowStart) / windowMs;
  const rows = await sql.query(COUNT, [key, windowStart, max, windowMs, lastWeight]);
  if (now - prunedAt > PRUNE_EVERY_MS) {
    prunedAt = now;
    await sql.query("delete from rate_limit_counts where window_start < $1::bigint", [
      now - KEEP_MS,
    ]);
  }
  return rows.length > 0;
}

/** `countWith` on the app's database. */
export async function countInDatabase(
  key: string,
  max: number,
  windowMs: number,
  now: number,
): Promise<boolean> {
  const { getSql } = await import("@/lib/db");
  return countWith(await getSql(), key, max, windowMs, now);
}

/** For tests: forget when old rows were last deleted. */
export function resetPrune(): void {
  prunedAt = 0;
}
