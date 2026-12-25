/** Runtime-only boundary for real application databases. The restore tools
 * deliberately use their separate isolated operator connections. */
export const RUNTIME_DATABASE_UNAVAILABLE = "PFR01";
const RECOVERY_DATABASE_PREFIX = "aperture_recovery_";
const RECOVERY_COMMENT_PREFIX = "aperture-isolated-recovery";
const PROBE_TIMEOUT_MS = 5_000;
/** People read this in the editor, operators in a log. It never says which database or why. */
const NOT_AVAILABLE = "Aperture's database is not available right now.";

export class RuntimeDatabaseUnavailableError extends Error {
  readonly code = RUNTIME_DATABASE_UNAVAILABLE;
  readonly status = 503;
  constructor() {
    super(NOT_AVAILABLE);
    this.name = "RuntimeDatabaseUnavailableError";
  }
}

export function isRuntimeDatabaseUnavailable(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === RUNTIME_DATABASE_UNAVAILABLE
  );
}

const reservedName = (name: string) => name.toLowerCase().startsWith(RECOVERY_DATABASE_PREFIX);
const reservedMarker = (marker: string) =>
  marker.trimStart().toLowerCase().startsWith(RECOVERY_COMMENT_PREFIX);

/** Reject the reserved recovery namespace before opening an app connection.
 * The actual server name/comment is also checked; a DNS/proxy alias must not
 * be able to bypass the check. No environment-based allow override exists. */
export function assertRuntimeDatabaseUrl(url: string): void {
  try {
    const parsed = new URL(url);
    if (
      !["postgres:", "postgresql:"].includes(parsed.protocol) ||
      reservedName(decodeURIComponent(parsed.pathname.slice(1))) ||
      parsed.searchParams.getAll("database").some(reservedName) ||
      parsed.searchParams.getAll("dbname").some(reservedName)
    )
      throw new Error();
  } catch {
    throw new RuntimeDatabaseUnavailableError();
  }
}

type QueryResult = { rows: unknown[]; command?: string; rowCount?: number | null };
type RuntimeProbeClient = {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
};
type ErrorListener = (error: Error) => void;
export type RuntimePoolClient = RuntimeProbeClient & {
  release(destroy?: boolean): void;
  on(event: "error", listener: ErrorListener): unknown;
  removeListener(event: "error", listener: ErrorListener): unknown;
};
export type RuntimePool = { connect(): Promise<RuntimePoolClient> };

// Shared object description is stored in pg_database, outside restored app
// tables. Schema-qualified catalog calls prevent search_path substitution.
// Return no identifiers or comment in any user-facing error.
const PROBE = `
  select d.datname::text as database_name,
    pg_catalog.shobj_description(d.oid,'pg_database') as recovery_marker
  from pg_catalog.pg_database d
  where d.datname=pg_catalog.current_database()`;

export async function assertRuntimeDatabase(client: RuntimeProbeClient): Promise<void> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race([
      client.query(PROBE),
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new RuntimeDatabaseUnavailableError()), PROBE_TIMEOUT_MS);
      }),
    ]);
    const [row] = result.rows as Array<{ database_name: unknown; recovery_marker: unknown }>;
    if (
      result.rows.length !== 1 ||
      !row ||
      typeof row.database_name !== "string" ||
      !row.database_name.trim() ||
      reservedName(row.database_name) ||
      (row.recovery_marker !== null && typeof row.recovery_marker !== "string") ||
      (typeof row.recovery_marker === "string" && reservedMarker(row.recovery_marker))
    )
      throw new RuntimeDatabaseUnavailableError();
  } catch {
    // Connection/catalog errors and malformed replies cannot grant access.
    throw new RuntimeDatabaseUnavailableError();
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

/** What a pool of `pg` takes by itself. */
const POOL_SIZE = 10;
/** PostgreSQL itself allows 100 connections unless told otherwise. */
const MAX_POOL_SIZE = 100;

/**
 * How many connections one pool may open, from APERTURE_DB_CONNECTIONS. Each server has two
 * pools: the app's and the one for sign-in. More help only where the database is far away,
 * so that connections spend their time waiting for answers.
 */
export function poolSize(setting: string | undefined): number {
  const size = Number(setting?.trim() || POOL_SIZE);
  if (Number.isInteger(size) && size >= 1 && size <= MAX_POOL_SIZE) return size;
  console.warn(
    `[db] APERTURE_DB_CONNECTIONS is not a number from 1 to ${MAX_POOL_SIZE}; using ${POOL_SIZE}`,
  );
  return POOL_SIZE;
}

/** Hold one actual pool connection for the probe and business statement.
 * Every ordinary statement checks again, even on a warm session. A denied
 * or uncertain connection is discarded on release. ROLLBACK/savepoint cleanup may clean
 * up an already verified but failed transaction, never read or commit data. */
export async function checkoutRuntimeConnection(pool: RuntimePool) {
  let client: RuntimePoolClient;
  try {
    client = await pool.connect();
  } catch {
    throw new RuntimeDatabaseUnavailableError();
  }
  let released = false;
  let checked = false;
  let denied = false;
  let discard = false;
  // The pool only listens for errors on idle connections. Without a listener
  // here, a connection lost while checked out (a failover, a restart, a killed
  // backend) is an unhandled "error" event, which ends the whole server process.
  const onLost = () => {
    denied = true;
    discard = true;
  };
  client.on("error", onLost);
  async function assertAvailable() {
    if (released || denied) throw new RuntimeDatabaseUnavailableError();
    try {
      await assertRuntimeDatabase(client);
      checked = true;
    } catch (error) {
      denied = true;
      discard = true;
      throw error;
    }
  }
  return {
    assertAvailable,
    async query(text: string, params: unknown[] = []) {
      if (released || denied) throw new RuntimeDatabaseUnavailableError();
      const rollback =
        /^rollback(?:\s+to\s+(?:savepoint\s+)?(?:"(?:[^"]|"")+"|[a-z_][a-z0-9_$]*))?$/i.test(
          text.trim(),
        );
      if (!(checked && rollback)) await assertAvailable();
      try {
        return await client.query(text, params);
      } catch (error) {
        // No application result returned. Let the existing transaction logic
        // roll back; never return a failed connection to the reusable pool.
        discard = true;
        throw error;
      }
    },
    release() {
      if (released) return;
      released = true;
      // The pool listens again as soon as it has the connection back.
      client.release(discard);
      client.removeListener("error", onLost);
    },
  };
}

export function runtimeUnavailableResponse(): Response {
  return Response.json(
    { error: NOT_AVAILABLE },
    { status: 503, headers: { "cache-control": "no-store" } },
  );
}

/** Covers HTTP/session-cache entry points which may otherwise not run SQL. */
export async function withRuntimeHttpGate(
  check: () => Promise<void>,
  next: () => Response | Promise<Response>,
): Promise<Response> {
  try {
    await check();
    return await next();
  } catch (error) {
    if (!isRuntimeDatabaseUnavailable(error)) throw error;
    return runtimeUnavailableResponse();
  }
}
