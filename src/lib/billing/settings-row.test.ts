import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { DEFAULT_SESSION_CENTS, DEFAULT_SESSION_TURNS } from "./cost.ts";
import { readOrMakeSettings } from "./settings-row.ts";

const db = new PGlite();
const sql = {
  query: async <T>(text: string, params?: unknown[]) => (await db.query<T>(text, params)).rows,
};
type Row = Record<string, unknown>;
const saved = (userId: string) => () =>
  sql.query<Row>("select * from user_settings where user_id = $1", [userId]);
const today = { month: "2026-12", day: "2026-12-23" };

before(async () => {
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of readdirSync(dir)
    .filter((name) => name.endsWith(".sql"))
    .sort())
    await db.exec(readFileSync(new URL(file, dir), "utf8"));
  await db.exec(`insert into "user" ("id","name","email","emailVerified") values
    ('new','New','new@example.test',true),('quick','Quick','quick@example.test',true)`);
});
after(() => db.close());

test("requests of a new account at the same moment all get the one row", async () => {
  const rows = await Promise.all(
    Array.from({ length: 5 }, () =>
      readOrMakeSettings(sql, saved("new"), { userId: "new", ...today }),
    ),
  );
  assert.equal((await saved("new")()).length, 1);
  for (const row of rows) assert.deepEqual(row, rows[0]);
  const { plan, model_source, usage_month, tab_day, hosted_used, tab_used } = rows[0];
  assert.deepEqual(
    { plan, model_source, usage_month, tab_day, hosted_used, tab_used },
    {
      plan: "hobby",
      model_source: "hosted",
      usage_month: today.month,
      tab_day: today.day,
      hosted_used: 0,
      tab_used: 0,
    },
  );
  // The limits come from the table's defaults, so they must be the ones the app explains.
  assert.equal(rows[0].session_cap_on, true);
  assert.equal(rows[0].session_cap_turns, DEFAULT_SESSION_TURNS);
  assert.equal(rows[0].session_cap_cents, DEFAULT_SESSION_CENTS);
});

test("a request that comes second keeps and shows what was chosen in between", async () => {
  await readOrMakeSettings(sql, saved("quick"), { userId: "quick", ...today });
  await sql.query("update user_settings set model_source = 'openai' where user_id = 'quick'");
  // It looked before the row was there.
  let looks = 0;
  const late = async () => (++looks === 1 ? [] : saved("quick")());
  const row = await readOrMakeSettings(sql, late, { userId: "quick", ...today });
  assert.equal(row.model_source, "openai");
});

test("a row that cannot be read back is said, not guessed", async () => {
  const none = async (): Promise<Row[]> => [];
  await assert.rejects(readOrMakeSettings(sql, none, { userId: "quick", ...today }), {
    message: "The account's settings could not be read. Reload the page.",
  });
});
