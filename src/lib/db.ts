import { pendingMigrations } from "../../scripts/migration-plan.mjs";
import { assertCommunityDeployment } from "../../scripts/community-deployment.mjs";
import { databaseSource, type DbSource } from "./database-source.ts";
import { hmrPeek, hmrSingleton } from "./hmr-singleton";
import { checkoutRuntimeConnection, RuntimeDatabaseUnavailableError } from "./runtime-database.ts";
import type { Query } from "./security/reencrypt.ts";

/** Written into the build by vite.config.ts. Absent where a script runs these files without Vite. */
declare const __BUILT_WITH_DATABASE__: boolean | undefined;

const processEnv = typeof process !== "undefined" ? process.env : {};
if (typeof window === "undefined") assertCommunityDeployment(processEnv);
// An empty/whitespace DATABASE_URL is an easy misconfig in deploy UIs, and means "unset".
const databaseUrl = processEnv.DATABASE_URL?.trim() || undefined;

/**
 * Active backend: real **Neon** when `DATABASE_URL` is set (deployed / configured
 * sandbox), otherwise a local embedded **PGLite** (Postgres compiled to WASM) so
 * the app has a working database even with nothing configured — the live preview
 * included. Swap in Neon later by just setting `DATABASE_URL`; no code changes.
 * A published site without it gets neither: see `databaseSource`.
 */
export const dbSource: DbSource = databaseSource({
  url: databaseUrl,
  published: Boolean(processEnv.GROK_PROJECT_ID?.trim()),
  builtWithDatabase: typeof __BUILT_WITH_DATABASE__ !== "undefined" && __BUILT_WITH_DATABASE__,
});
if (dbSource === "missing")
  console.error("[db] DATABASE_URL is not set on a published site: nothing can be read or saved.");

/**
 * Minimal shared SQL surface, satisfied by both Neon and PGLite. Both the
 * tagged-template and `.query()` forms resolve to an array of row objects:
 *
 *   const sql = await getSql();
 *   const rows = await sql`select * from projects where id = ${id}`; // parameterized
 *   const rows2 = await sql.query("select * from projects where id = $1", [id]);
 */
export interface Sql {
  <T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]>;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export type TransactionRunner = <T>(fn: (tx: Sql) => Promise<T>) => Promise<T>;

type PGliteInstance = import("@electric-sql/pglite").PGlite;
const PGLITE_KEY = "__pgliteInstance__";

/**
 * Result-type parity: Postgres sends every value as text plus a type OID — the
 * JS value is the DRIVER's parsing choice, and pg and PGLite disagree (pg:
 * int8 -> string, date -> local-midnight Date; PGLite: int8 -> BigInt, which
 * JSON.stringify rejects, date -> UTC Date). Normalize both so preview and
 * production return identical, JSON-safe shapes:
 *   int8/bigint (incl. count(*)) -> number (past 2^53 loses precision — cast
 *                                   `::text` if you ever need huge integers)
 *   date                         -> 'YYYY-MM-DD' string
 *   interval                     -> Postgres interval text
 * numeric already comes back as a string on both (arbitrary precision).
 */
const OID_INT8 = 20;
const OID_DATE = 1082;
const OID_INTERVAL = 1186;
const identity = (v: string) => v;

type Run = <T>(text: string, params: unknown[]) => Promise<T[]>;

/** Wrap a query runner in the tagged-template + `.query()` `Sql` surface. */
function toSql(run: Run): Sql {
  const sql = (async <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> => {
    // Rebuild with $1, $2, … placeholders so values stay parameterized.
    let text = strings[0];
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return run<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    run<T>(text, params);
  return sql;
}

/** The one pool of this process; warm serverless instances reuse it. */
function runtimePool() {
  return hmrSingleton("__runtimePgPool__", async () => {
    // Regular Postgres driver: node-postgres (`pg`) — works directly with Neon's
    // pooled endpoint.
    const { types } = await import("pg");
    const { createRuntimePostgresPool } = await import("./runtime-postgres.server.ts");
    types.setTypeParser(OID_INT8, Number);
    types.setTypeParser(OID_DATE, identity);
    types.setTypeParser(OID_INTERVAL, identity);
    if (!databaseUrl) throw new RuntimeDatabaseUnavailableError();
    return createRuntimePostgresPool(databaseUrl);
  });
}

function createNeonSql(): Promise<Sql> {
  return hmrSingleton("__runtimeGuardedPgSqlPromise__", async () => {
    const pool = await runtimePool();
    return toSql(async <T>(text: string, params: unknown[]) => {
      const connection = await checkoutRuntimeConnection(pool);
      try {
        const res = await connection.query(text, params);
        return res.rows as T[];
      } finally {
        connection.release();
      }
    });
  });
}

/**
 * A connection of one's own, for statements that belong to one transaction. End the transaction
 * before `release`: the next request gets the same connection. Only with DATABASE_URL.
 */
export async function ownConnection(): Promise<{ query: Query; release(): void }> {
  if (dbSource !== "neon") throw new RuntimeDatabaseUnavailableError();
  const connection = await checkoutRuntimeConnection(await runtimePool());
  return {
    query: async (text, params) =>
      (await connection.query(text, params)).rows as Record<string, unknown>[],
    release: connection.release,
  };
}

/** Runs `work` in one transaction: all of it is kept, or nothing when it throws. */
export async function inTransaction<T>(work: (query: Query) => Promise<T>): Promise<T> {
  const { query, release } = await ownConnection();
  try {
    await query("begin isolation level read committed", []);
    const result = await work(query);
    await query("commit", []);
    return result;
  } catch (error) {
    await query("rollback", []).catch(() => undefined);
    throw error;
  } finally {
    release();
  }
}

async function createPgliteSql(): Promise<Sql> {
  // Embedded Postgres, imported on demand so it never loads on the Neon path.
  // One in-memory instance per process, shared across HMR module instances, so
  // data survives source edits (it resets on dev-server restart).
  const pg = await hmrSingleton(PGLITE_KEY, async (): Promise<PGliteInstance> => {
    const { PGlite } = await import("@electric-sql/pglite");
    const pg = new PGlite({
      parsers: {
        [OID_INT8]: Number,
        [OID_DATE]: identity,
        [OID_INTERVAL]: identity,
      },
    });
    await pg.waitReady;
    await pg.exec(
      "create table if not exists _migrations (name text primary key, applied_at timestamptz not null default now())",
    );
    return pg;
  });

  // Apply migrations/ (the single schema source) so preview matches production.
  // SQL is inlined by the bundler via import.meta.glob (no runtime fs); applied
  // files are tracked in _migrations. The glob does not descend, so the opt-in
  // auth schema under migrations/auth/ stays out. Runs once per module instance
  // — so an HMR reload after adding a migration file applies it live — with
  // passes serialized on a global chain so concurrent callers never
  // double-apply.
  const migrate = async (): Promise<void> => {
    const migrations = import.meta.glob("/migrations/*.sql", {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>;
    const doneRows = await pg.query<{ name: string }>("select name from _migrations");
    const done = doneRows.rows.map((r) => r.name);
    for (const { name, path } of pendingMigrations(Object.keys(migrations), done)) {
      // Apply + record atomically (parity with scripts/migrate.mjs) so a failed
      // statement can't leave a file half-applied but untracked.
      await pg.transaction(async (tx) => {
        await tx.exec(migrations[path]);
        await tx.query("insert into _migrations (name) values ($1)", [name]);
      });
    }
  };
  // One pass at a time across HMR instances: concurrent passes race on the `_migrations` insert.
  const chain = hmrSingleton("__pgliteMigrateChain__", () => ({ tail: Promise.resolve() }));
  const pass = chain.tail
    .catch(() => undefined) // an earlier failed pass must not wedge the chain
    .then(migrate);
  chain.tail = pass;
  await pass;

  return toSql(async <T>(text: string, params: unknown[]) => {
    const result = await pg.query<T>(text, params);
    return result.rows;
  });
}

let sqlPromise: Promise<Sql> | null = null;

async function createSql(): Promise<Sql> {
  if (typeof window !== "undefined") {
    throw new Error(
      "@/lib/db is server-only — call getSql() from a createServerFn handler " +
        "or a server route loader, never from client code.",
    );
  }
  if (dbSource === "missing") throw new RuntimeDatabaseUnavailableError();
  return dbSource === "neon" ? createNeonSql() : createPgliteSql();
}

/**
 * Get the shared, **server-only** SQL client. Neon when `DATABASE_URL` is set,
 * otherwise the local PGLite fallback. Memoized — safe to call per request.
 *
 * Schema comes from `migrations/*.sql`, auto-applied before the first query on
 * both backends — define tables there, never inline in server functions.
 */
export function getSql(): Promise<Sql> {
  sqlPromise ??= createSql().catch((err) => {
    sqlPromise = null; // don't memoize failures — let the next call retry
    throw err;
  });
  return sqlPromise;
}

/**
 * The shared PGLite instance (preview only), with `migrations/*.sql` applied.
 * Lets Better Auth persist to the SAME embedded DB as app data in preview (via a
 * Kysely dialect). Throws when `DATABASE_URL` is set (that path uses Neon).
 */
/**
 * Run `fn` inside a single READ COMMITTED SQL transaction on the active backend.
 * Rolls back automatically if `fn` throws.
 */
export async function withTransaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T> {
  if (typeof window !== "undefined") {
    throw new Error(
      "@/lib/db is server-only — call withTransaction() from a server handler, never from client code.",
    );
  }
  if (dbSource === "pglite") {
    const pg = await getPglite();
    return pg.transaction(async (tx) =>
      fn(
        toSql(async <R>(text: string, params: unknown[]) => {
          const res = await tx.query<R>(text, params);
          return res.rows;
        }),
      ),
    );
  }
  const pool = await runtimePool();
  const connection = await checkoutRuntimeConnection(pool);
  try {
    await connection.query("begin");
    const tx = toSql(async <R>(text: string, params: unknown[]) => {
      const res = await connection.query(text, params);
      return res.rows as R[];
    });
    const result = await fn(tx);
    await connection.query("commit");
    return result;
  } catch (error) {
    try {
      await connection.query("rollback");
    } catch {
      // Connection will be released; surface the original error.
    }
    throw error;
  } finally {
    connection.release();
  }
}

export async function getPglite(): Promise<import("@electric-sql/pglite").PGlite> {
  if (dbSource === "missing") throw new RuntimeDatabaseUnavailableError();
  if (dbSource !== "pglite") {
    throw new Error("getPglite() is only available on the PGLite fallback (no DATABASE_URL)");
  }
  await getSql();
  const pg = await hmrPeek<Promise<PGliteInstance>>(PGLITE_KEY);
  if (!pg) throw new Error("PGLite instance failed to initialize");
  return pg;
}

/**
 * Finish DB bootstrap before the server handles traffic.
 *
 * - **PGLite** (preview / no `DATABASE_URL`): open the in-memory DB and apply
 *   `migrations/*.sql`. Idempotent — concurrent callers share one promise.
 * - **Neon**: verify the actual runtime database, not just its URL. No
 *   application SQL or authentication can access an isolated target.
 *
 * Vite `configureServer` awaits this at dev startup; production imports of this
 * module kick it off immediately (see bottom of file).
 */
export function ensureDbReady(): Promise<void> {
  if (dbSource !== "pglite") return assertRuntimeDatabaseAvailable();
  return getSql().then(() => undefined);
}

/** Explicit guard for endpoints which can use cached sessions or do external
 * work without querying app rows. Preview is intentionally unchanged. */
export async function assertRuntimeDatabaseAvailable(): Promise<void> {
  if (dbSource === "pglite") return;
  try {
    const sql = await getSql();
    await sql.query("select 1");
  } catch {
    throw new RuntimeDatabaseUnavailableError();
  }
}

// Server-only eager start: kick PGLite bootstrap as soon as this module loads in
// Node. Client bundles never hit this path (`getSql` throws in the browser).
if (typeof window === "undefined" && dbSource === "pglite") {
  hmrSingleton("__pgBootstrapPromise__", () =>
    ensureDbReady().catch((err) => {
      console.error("[db] PGLite bootstrap failed:", err);
      throw err;
    }),
  );
}
