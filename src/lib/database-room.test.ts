import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "./db.ts";
import { databaseRoom } from "./database-room.ts";

test("the database says how much room it takes, and what its host allows", async () => {
  const pg = new PGlite();
  try {
    const sql: Pick<Sql, "query"> = {
      query: async <T>(text: string, params?: unknown[]) => (await pg.query<T>(text, params)).rows,
    };
    const alone = await databaseRoom(sql);
    assert.ok(alone.used > 1_000_000, `${alone.used} bytes`);
    assert.equal(alone.allowed, null);

    await pg.exec(`set neon.max_cluster_size = '512MB'`);
    const limited = await databaseRoom(sql);
    assert.equal(limited.allowed, 512 * 1024 * 1024);
    // Every database of the server counts there, also the two each server is made with.
    assert.ok(limited.used > alone.used);

    await pg.exec(`set neon.max_cluster_size = '-1'`);
    assert.equal((await databaseRoom(sql)).allowed, null);
  } finally {
    await pg.close();
  }
});
