import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import {
  assertRuntimeDatabase,
  assertRuntimeDatabaseUrl,
  checkoutRuntimeConnection,
  isRuntimeDatabaseUnavailable,
  poolSize,
  RuntimeDatabaseUnavailableError,
  withRuntimeHttpGate,
} from "./runtime-database.ts";

const normal = { database_name: "application", recovery_marker: null };
const denied = (err: unknown) =>
  isRuntimeDatabaseUnavailable(err) && err instanceof Error && !err.message.includes("private");
const probe = (rows: unknown[]) => ({ query: async () => ({ rows }) });

test("runtime URL refuses reserved names, escaped names and connection overrides before opening a pool", () => {
  for (const url of [
    "postgresql://user:private@db.example/app",
    "postgres://user:private@db.example/app?sslmode=require",
  ])
    assert.doesNotThrow(() => assertRuntimeDatabaseUrl(url));
  for (const url of [
    "postgresql://user:private@db.example/aperture_recovery_fixture01",
    "postgresql://user:private@db.example/%61perture_recovery_fixture01",
    "postgresql://user:private@db.example/APERTURE_RECOVERY_fixture01",
    "postgresql://user:private@db.example/app?dbname=aperture_recovery_fixture01",
    "postgresql://user:private@db.example/app?database=aperture_recovery_fixture01",
    "not-a-url-private",
  ])
    assert.throws(() => assertRuntimeDatabaseUrl(url), denied);
});

test("actual database probe fails closed for names, markers, malformed catalog and failed verification", async () => {
  await assertRuntimeDatabase(probe([normal]));
  await assertRuntimeDatabase(probe([{ ...normal, recovery_marker: "unrelated comment" }]));
  for (const row of [
    { ...normal, database_name: "aperture_recovery_fixture01" },
    { ...normal, recovery_marker: "aperture-isolated-recovery:private" },
    { ...normal, recovery_marker: " APERTURE-ISOLATED-RECOVERY-malformed" },
    { ...normal, recovery_marker: undefined },
    { ...normal, recovery_marker: true },
    { ...normal, database_name: "" },
    null,
  ])
    await assert.rejects(assertRuntimeDatabase(probe([row])), denied);
  await assert.rejects(assertRuntimeDatabase(probe([])), denied);
  await assert.rejects(assertRuntimeDatabase(probe([normal, normal])), denied);
  await assert.rejects(
    assertRuntimeDatabase({
      query: async () => {
        throw new Error("private");
      },
    }),
    denied,
  );
});

function fixture() {
  let row: unknown = normal;
  const calls: string[] = [];
  const releases: boolean[] = [];
  let failSql = false;
  const client = new EventEmitter();
  return {
    client,
    calls,
    releases,
    mark() {
      row = { ...normal, recovery_marker: "aperture-isolated-recovery:private" };
    },
    failSql() {
      failSql = true;
    },
    pool: {
      async connect() {
        return Object.assign(client, {
          async query(text: string) {
            if (text.includes("pg_catalog.pg_database")) {
              calls.push("probe");
              return { rows: [row] };
            }
            calls.push(text);
            if (failSql) {
              failSql = false;
              throw new Error("synthetic query failure");
            }
            return { rows: [{ ok: true }] };
          },
          release(discard = false) {
            releases.push(discard);
          },
        });
      },
    },
  };
}

test("checked-out runtime SQL rechecks every statement and discards a now-denied warm connection", async () => {
  const f = fixture();
  const conn = await checkoutRuntimeConnection(f.pool);
  assert.deepEqual((await conn.query("select sample")).rows, [{ ok: true }]);
  f.mark();
  await assert.rejects(conn.query("insert forbidden"), denied);
  await assert.rejects(conn.query("select forbidden"), denied);
  conn.release();
  conn.release();
  assert.deepEqual(f.calls, ["probe", "select sample", "probe"]);
  assert.deepEqual(f.releases, [true]);
  const next = await checkoutRuntimeConnection(f.pool);
  await assert.rejects(next.query("update forbidden"), denied);
  next.release();
  assert.equal(f.calls.at(-1), "probe");
  assert.deepEqual(f.releases, [true, true]);
});

test("transaction cleanup preserves rollback after ordinary SQL errors, but never commits after denial", async () => {
  const f = fixture();
  const conn = await checkoutRuntimeConnection(f.pool);
  await conn.query("begin");
  f.failSql();
  await assert.rejects(conn.query("insert invalid"), /synthetic query failure/);
  await conn.query("rollback");
  conn.release();
  assert.deepEqual(f.calls, ["probe", "begin", "probe", "insert invalid", "rollback"]);
  assert.deepEqual(f.releases, [true]);

  const f2 = fixture();
  const next = await checkoutRuntimeConnection(f2.pool);
  await next.query("begin");
  f2.mark();
  await assert.rejects(next.query("commit"), denied);
  next.release();
  assert.deepEqual(f2.calls, ["probe", "begin", "probe"]);
  assert.deepEqual(f2.releases, [true]);
});

test("connection and HTTP gates fail closed, without invoking cached auth or work callbacks", async () => {
  await assert.rejects(
    checkoutRuntimeConnection({
      connect: async () => {
        throw new Error("private");
      },
    }),
    denied,
  );
  let invoked = 0;
  const work = () => {
    invoked++;
    return new Response("ok");
  };
  const failure = await withRuntimeHttpGate(async () => {
    throw new RuntimeDatabaseUnavailableError();
  }, work);
  assert.equal(failure.status, 503);
  assert.equal(failure.headers.get("cache-control"), "no-store");
  assert.deepEqual(await failure.json(), {
    error: "Aperture's database is not available right now.",
  });
  assert.equal(invoked, 0);
  const success = await withRuntimeHttpGate(async () => {}, work);
  assert.equal(success.status, 200);
  assert.equal(invoked, 1);
  const later = await withRuntimeHttpGate(
    async () => {},
    async () => {
      throw new RuntimeDatabaseUnavailableError();
    },
  );
  assert.equal(later.status, 503);
  await assert.rejects(
    withRuntimeHttpGate(
      async () => {},
      async () => {
        throw new Error("unrelated");
      },
    ),
    /unrelated/,
  );
});

test("a connection lost while in use fails that request without ending the process", async () => {
  const f = fixture();
  const conn = await checkoutRuntimeConnection(f.pool);
  await conn.query("begin");
  // An EventEmitter throws an "error" event nobody listens for.
  assert.doesNotThrow(() => f.client.emit("error", new Error("private: connection terminated")));
  await assert.rejects(conn.query("insert late"), denied);
  await assert.rejects(conn.query("rollback"), denied);
  conn.release();
  assert.deepEqual(f.calls, ["probe", "begin"]);
  assert.deepEqual(f.releases, [true]);
  assert.equal(f.client.listenerCount("error"), 0, "the pool listens again after release");
});

test("the number of connections is a setting, and nonsense keeps the usual ten", (t) => {
  const warned = t.mock.method(console, "warn", () => undefined);
  assert.deepEqual(
    [undefined, "", " ", "40", " 1 ", "100"].map(poolSize),
    [10, 10, 10, 40, 1, 100],
  );
  assert.equal(warned.mock.callCount(), 0);
  assert.deepEqual(["0", "-5", "101", "2.5", "many"].map(poolSize), [10, 10, 10, 10, 10]);
  assert.equal(warned.mock.callCount(), 5);
});
