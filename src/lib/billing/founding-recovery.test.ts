import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
import { recoverFounding, refreshFoundingHold } from "./founding-recovery.ts";

test("idle checkout recovery checks ownership, payment state, activity and the billing lock", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
 create table user_settings(user_id text primary key,billing_operation_id text,billing_operation_kind text,billing_operation_started_at timestamptz,billing_checkout_txn text,billing_checkout_at timestamptz,billing_subscription_id text,billing_status text);
 create function aperture_account_deleted(text) returns boolean language sql as 'select false';
 create function aperture_claim_billing_operation(text,text,text) returns boolean language plpgsql as $$
 begin
 update user_settings set billing_operation_id=$2 where user_id=$1 and billing_operation_id is null;
 return found;
 end;$$;`);
    await pg.exec(
      await readFile(
        new URL("../../../migrations/0053_founding_slots.sql", import.meta.url),
        "utf8",
      ),
    );
    await pg.exec(`
 insert into user_settings(user_id,billing_checkout_txn,billing_checkout_at)
 select 'u'||n,'txn'||n,now()-interval '25 hours' from generate_series(1,9) n;
 update founding_slots set user_id='u'||slot,operation_id='op'||slot,checkout_id='txn'||slot where plan='pro' and slot<=9;
 update user_settings set billing_operation_id='busy' where user_id='u3';
 update user_settings set billing_subscription_id='paid',billing_status='active' where user_id='u4';
 update user_settings set billing_checkout_at=null where user_id='u5';
 update user_settings set billing_checkout_txn='new' where user_id='u6';
 update user_settings set billing_checkout_at=now()-interval '23 hours' where user_id='u7';
 update founding_slots set checkout_id=null where user_id='u8';
 `);
    const db = {
      query: async <T>(sql: string, args: unknown[] = []) => (await pg.query<T>(sql, args)).rows,
    };
    await assert.rejects(refreshFoundingHold(db, "u3", "txn3", "wrong"));
    await refreshFoundingHold(db, "u3", "txn3", "busy");
    await pg.exec("update user_settings set billing_operation_id=null where user_id='u3'");
    const race = {
      query: async <T>(sql: string, args: unknown[] = []) => {
        const rows = await db.query<T>(sql, args);
        if (sql.includes("order by random()"))
          await pg.exec("update user_settings set billing_checkout_at=now() where user_id='u9'");
        return rows;
      },
    };
    const calls: string[] = [];
    const result = await recoverFounding(race, async (txn, owner) => {
      calls.push(txn + "/" + owner);
      if (txn === "txn2") throw new Error("unconfirmed cancellation");
    });
    assert.deepEqual(calls.sort(), ["txn1/u1", "txn2/u2"]);
    assert.deepEqual(result, { checked: 3, released: 1, deferred: 1 });
    const held = await db.query<{ slot: number }>(
      "select slot from founding_slots where operation_id is not null order by slot",
    );
    assert.deepEqual(
      held.map((r) => r.slot),
      [2, 3, 4, 5, 6, 7, 8, 9],
    );
    assert.deepEqual(await recoverFounding(db, async () => {}), {
      checked: 1,
      released: 1,
      deferred: 0,
    });
    assert.deepEqual(await recoverFounding(db, async () => {}), {
      checked: 0,
      released: 0,
      deferred: 0,
    });
  } finally {
    await pg.close();
  }
});
