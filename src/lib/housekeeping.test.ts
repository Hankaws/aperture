import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { removeExpired } from "./housekeeping.ts";
import type { Query } from "./jobs/retention.ts";

test("once a day, sign-ins that ran out and month-old background jobs go for everybody", async () => {
  const pg = new PGlite();
  try {
    const dir = new URL("../../migrations/", import.meta.url);
    const files = readdirSync(dir).filter((name) => name.endsWith(".sql"));
    for (const file of files.sort()) await pg.exec(readFileSync(new URL(file, dir), "utf8"));
    const query: Query = async (text, params) =>
      (await pg.query<Record<string, unknown>>(text, params)).rows;
    await pg.exec(`
      insert into "user"(id,name,email,"emailVerified")
        values ('ann','Ann','ann@example.test',true),('bob','Bob','bob@example.test',true);
    `);
    const signIn = (id: string, userId: string, days: number) =>
      query(
        `insert into "session" ("id", "token", "userId", "expiresAt", "updatedAt", "ipAddress")
         values ($1, $1, $2, now() + make_interval(days => $3::int), now(), '192.0.2.1')`,
        [id, userId, days],
      );
    const job = (id: string, days: number) =>
      query(
        `insert into user_jobs (id, user_id, kind, instruction, status, created_at, finished_at)
         values ($1, 'ann', 'composer', 'x', 'done', now(), now() - make_interval(days => $2::int))`,
        [id, days],
      );
    const left = async () => ({
      signIns: (await query(`select "id" from "session" order by "id"`, [])).map((row) => row.id),
      jobs: (await query("select id from user_jobs order by id", [])).map((row) => row.id),
    });
    await signIn("ann-now", "ann", 7);
    await signIn("ann-then", "ann", -1);
    await signIn("bob-then", "bob", -200);
    await job("job-new", 1);
    await job("job-old", 31);

    const day = 86_400_000;
    await removeExpired(query, 10 * day);
    assert.deepEqual(await left(), { signIns: ["ann-now"], jobs: ["job-new"] });

    // The same server copy, later that day: it does not look again.
    await signIn("bob-later", "bob", -1);
    await removeExpired(query, 11 * day - 1);
    assert.deepEqual((await left()).signIns, ["ann-now", "bob-later"]);
    await removeExpired(query, 11 * day);
    assert.deepEqual((await left()).signIns, ["ann-now"]);
  } finally {
    await pg.close();
  }
});
