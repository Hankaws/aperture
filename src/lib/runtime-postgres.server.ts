import { Pool } from "pg";
import {
  PostgresDialect,
  type PostgresCursor,
  type PostgresPoolClient,
  type PostgresQueryResult,
} from "kysely";
import {
  assertRuntimeDatabaseUrl,
  checkoutRuntimeConnection,
  poolSize,
  RuntimeDatabaseUnavailableError,
  type RuntimePool,
} from "./runtime-database.ts";

/** Only for real application traffic; no operator/recovery bypass. */
export function createRuntimePostgresPool(connectionString: string): Pool {
  try {
    assertRuntimeDatabaseUrl(connectionString);
    const pool = new Pool({
      connectionString,
      connectionTimeoutMillis: 5_000,
      max: poolSize(process.env.APERTURE_DB_CONNECTIONS),
    });
    pool.on("error", () => console.warn("[db] idle application database connection failed"));
    return pool;
  } catch {
    throw new RuntimeDatabaseUnavailableError();
  }
}

/** Kysely's Postgres driver uses this restricted checkout facade for Better
 * Auth. Keep its transactional behavior; never expose the raw pg client
 * or use a cursor path that could skip the statement-level guard. */
export function guardedAuthPool(pool: RuntimePool & { end(): Promise<void> }) {
  return {
    end: () => pool.end(),
    async connect(): Promise<PostgresPoolClient> {
      const checked = await checkoutRuntimeConnection(pool);
      try {
        await checked.assertAvailable();
      } catch (error) {
        checked.release();
        throw error;
      }
      function query<R>(
        text: string,
        params: ReadonlyArray<unknown>,
      ): Promise<PostgresQueryResult<R>>;
      function query<R>(cursor: PostgresCursor<R>): PostgresCursor<R>;
      function query<R>(
        text: string | PostgresCursor<R>,
        params: ReadonlyArray<unknown> = [],
      ): Promise<PostgresQueryResult<R>> | PostgresCursor<R> {
        if (typeof text !== "string") throw new Error("Runtime database cursors are not enabled.");
        return checked.query(text, [...params]) as Promise<PostgresQueryResult<R>>;
      }
      return { query, release: checked.release };
    },
  };
}

export function runtimeAuthDialect(connectionString: string) {
  // The real pool is constructed lazily, not during the auth singleton's
  // initialization or bundling. Both paths use the same checked facade.
  return new PostgresDialect({
    pool: async () => guardedAuthPool(createRuntimePostgresPool(connectionString)),
  });
}
