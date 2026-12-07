import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { countWith, KEEP_MS, resetPrune } from "./rate-limit-store.ts";

/**
 * The shared count on a real Postgres (PGLite, in memory) with the app's own migration. Two
 * server copies are two callers of the same database: each has its own memory, so only this
 * count stands between a loop spread across them and twice the limit.
 */

let db: PGlite;
const sql = {
  query: async (text: string, params?: unknown[]) => (await db.query(text, params)).rows,
};

before(async () => {
  db = new PGlite();
  await db.exec(
    readFileSync(new URL("../../../migrations/0023_rate_limits.sql", import.meta.url), "utf8"),
  );
});

after(async () => {
  await db.close();
});

test("calls from two server copies count against one limit", async () => {
  const t0 = 1_200_000; // a window's start, so the last window weighs nothing
  const copies = [sql, sql];
  let let_through = 0;
  for (let i = 0; i < 10; i++) {
    if (await countWith(copies[i % 2]!, "save:u1", 6, 60_000, t0 + i)) let_through++;
  }
  assert.equal(let_through, 6);
  // Someone else, and the same person's other limits, are counted apart.
  assert.ok(await countWith(sql, "save:u2", 6, 60_000, t0 + 20));
  assert.ok(await countWith(sql, "import:u1", 6, 60_000, t0 + 20));
});

test("calls at once from many copies never pass the limit", async () => {
  const t0 = 2_400_000;
  const answers = await Promise.all(
    Array.from({ length: 25 }, (_, i) => countWith(sql, "burst:u1", 10, 60_000, t0 + i)),
  );
  assert.equal(answers.filter(Boolean).length, 10);
});

test("refused calls are not counted, so they do not lengthen the wait", async () => {
  const t0 = 3_600_000;
  for (let i = 0; i < 3; i++) assert.ok(await countWith(sql, "k", 3, 60_000, t0 + i));
  for (let i = 0; i < 20; i++)
    assert.equal(await countWith(sql, "k", 3, 60_000, t0 + 100 + i), false);
  const [row] = (await sql.query("select hits from rate_limit_counts where key = 'k'")) as {
    hits: number;
  }[];
  assert.equal(row?.hits, 3);
  // The next window, once the last one has slid mostly out, lets calls through again.
  assert.ok(await countWith(sql, "k", 3, 60_000, t0 + 60_000 + 45_000));
});

test("a steady pace under the limit is never refused across window edges", async () => {
  const t0 = 6_000_000;
  for (let i = 0; i < 300; i++) {
    assert.ok(await countWith(sql, "steady", 30, 60_000, t0 + i * 2_100), `call ${i + 1}`);
  }
});

test("a burst right after a full window is still held by the part of it inside the last minute", async () => {
  const t0 = 9_000_000;
  for (let i = 0; i < 10; i++) assert.ok(await countWith(sql, "edge", 10, 60_000, t0 + 59_000 + i));
  // A second into the next window almost all of the last one still counts: a count that started
  // afresh would let ten more through here.
  let let_through = 0;
  for (let i = 0; i < 10; i++)
    if (await countWith(sql, "edge", 10, 60_000, t0 + 61_000 + i)) let_through++;
  assert.equal(let_through, 1);
});

test("rows older than a few windows are deleted as calls come in", async () => {
  resetPrune();
  const t0 = 20_000_000;
  await countWith(sql, "old", 5, 60_000, t0);
  await countWith(sql, "new", 5, 60_000, t0 + KEEP_MS + 120_000);
  const keys = (
    await sql.query("select key from rate_limit_counts where key in ('old', 'new')")
  ).map((row) => (row as { key: string }).key);
  assert.deepEqual(keys, ["new"]);
});
