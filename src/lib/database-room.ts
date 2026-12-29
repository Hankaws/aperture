/**
 * How much room the database takes, and how much its host allows. A full database still answers, so
 * nothing else on the health page would show that nobody can sign in or save any more.
 *
 * Neon says its limit in a setting, refuses what grows past it and counts every database of the
 * server (https://neon.com/docs/introduction/reduce-storage). Elsewhere only the size is known.
 */
import type { Sql } from "./db.ts";

/** In bytes. `allowed` is null where the host names no limit. */
export type DatabaseRoom = { used: number; allowed: number | null };

export async function databaseRoom(sql: Pick<Sql, "query">): Promise<DatabaseRoom> {
  const [row] = await sql.query<{ used: unknown; allowed: unknown }>(`
    with host as (select current_setting('neon.max_cluster_size', true) as says)
    select pg_size_bytes(says) as allowed,
           case when says is null then pg_database_size(current_database())
                else (select sum(pg_database_size(datname)) from pg_database) end as used
    from host`);
  const allowed = Number(row!.allowed);
  // Neon writes -1 where there is no limit.
  return { used: Number(row!.used), allowed: allowed > 0 ? allowed : null };
}
