import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { knownJobs, withKnown } from "./known.ts";
import { readJobs } from "./list.ts";
import type { Query } from "./retention.ts";
import type { JobRecord } from "./types.ts";

const dir = new URL("../../../migrations/", import.meta.url);
const pg = new PGlite();
for (const file of readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort())
  await pg.exec(readFileSync(new URL(file, dir), "utf8"));
const query: Query = async (text, params) =>
  (await pg.query<Record<string, unknown>>(text, params)).rows;
after(() => pg.close());
beforeEach(() => pg.exec("delete from user_jobs"));

/** One job of "u", `minutes` old, with whatever else its row has. */
async function job(id: string, status: string, minutes: number, more: Record<string, string> = {}) {
  const ended = ["done", "failed", "stopped"].includes(status);
  const names = Object.keys(more);
  await query(
    `insert into user_jobs (id, user_id, kind, instruction, status, created_at, finished_at${names.map((n) => `, ${n}`).join("")})
     values ($1, 'u', 'composer', 'x', $2, now() - make_interval(mins => $3::int),
       ${ended ? "now() - make_interval(mins => $3::int)" : "null"}${names.map((n) => `, ${more[n]}`).join("")})`,
    [id, status, minutes],
  );
}

/** What the browser makes of the rows. */
const answer = (rows: Record<string, unknown>[]) =>
  rows.map((row) =>
    row.same
      ? { id: String(row.id), same: true as const }
      : ({
          id: String(row.id),
          text: row.result_text,
          figures: row.figures,
          mark: row.mark,
        } as JobRecord),
  );
const text = (value: string) => ({ result_text: `'${value}'` });

test("a job is sent once, and again with every change", async () => {
  await job("new", "running", 0, { job_claimed_at: "now()", job_seen_at: "now()" });
  await job("done", "done", 1, text("the long reply"));
  await job("failed", "failed", 2, text("half a reply"));
  await job("theirs", "done", 3);
  await query("update user_jobs set user_id = 'v' where id = 'theirs'", []);
  let had: JobRecord[] = [];
  /** The next look of the same browser: what it is sent, and what it has then. */
  const look = async () => {
    const { rows } = await readJobs(query, "u", null, knownJobs(had));
    had = withKnown(answer(rows), had);
    return rows.filter((row) => !row.same).map((row) => row.id);
  };

  assert.deepEqual(await look(), ["new", "done", "failed"]);
  assert.deepEqual(await look(), []);

  // One is done, and what it used is written a moment later.
  await query(
    "update user_jobs set status = 'done', finished_at = now(), result_text = 'a reply' where id = 'new'",
    [],
  );
  assert.deepEqual(await look(), ["new"]);
  await query(`update user_jobs set figures = '{"ms": 5}' where id = 'new'`, []);
  assert.deepEqual(await look(), ["new"]);

  // Tried again, and over a moment later.
  await query("update user_jobs set status = 'queued', finished_at = null where id = 'failed'", []);
  assert.deepEqual(await look(), ["failed"]);
  await query(
    "update user_jobs set status = 'done', finished_at = now(), result_text = 'all of it' where id = 'failed'",
    [],
  );
  assert.deepEqual(await look(), ["failed"]);

  assert.deepEqual(await look(), []);
  assert.deepEqual(
    had.map((one) => [one.id, one.text, one.figures]),
    [
      ["new", "a reply", { ms: 5 }],
      ["done", "the long reply", null],
      ["failed", "all of it", null],
    ],
  );
});

test("the browser names the jobs it was sent, and keeps none that the list no longer has", () => {
  const job = (id: string, mark?: string) => ({ id, mark }) as JobRecord;
  // One it has just started came without a mark.
  const jobs = [job("started"), job("a", "1"), job("b", "2")];
  assert.deepEqual(knownJobs(jobs), [
    { id: "a", mark: "1" },
    { id: "b", mark: "2" },
  ]);
  const next = job("a", "3");
  assert.deepEqual(withKnown([next, { id: "b", same: true }], jobs), [next, jobs[2]]);
});

test("the same look says when a job has lost its server, waits, or is past its time", async () => {
  const look = async () => {
    const { gone, past, waiting } = await readJobs(query, "u", null);
    return { gone, past, waiting };
  };
  const quiet = { gone: false, past: false, waiting: false };
  assert.deepEqual(await look(), quiet);
  await job("alive", "running", 40, {
    job_claimed_at: "now() - interval '14 minutes'",
    job_seen_at: "now() - interval '59 seconds'",
  });
  await job("done", "done", 60 * 24 * 29);
  assert.deepEqual(await look(), quiet);

  await query("update user_jobs set job_seen_at = now() - interval '61 seconds'", []);
  assert.deepEqual(await look(), { ...quiet, gone: true });
  await pg.exec("delete from user_jobs");
  await job("never-seen", "running", 16);
  assert.deepEqual(await look(), { ...quiet, gone: true });
  await pg.exec("delete from user_jobs");
  await job("queued", "queued", 1, { payload: "'sealed'" });
  assert.deepEqual(await look(), { ...quiet, waiting: true });
  await pg.exec("delete from user_jobs");
  await job("old", "done", 60 * 24 * 31);
  assert.deepEqual(await look(), { ...quiet, past: true });
  await pg.exec("delete from user_jobs");
  for (let i = 0; i < 31; i++) await job(`many-${i}`, "done", i);
  assert.deepEqual(await look(), { ...quiet, past: true });
  assert.equal((await readJobs(query, "u", null)).rows.length, 30);
});
