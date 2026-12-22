import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { withBillingOperation, BILLING_BUSY } from "./operation-lock.ts";

test("durable billing claims exclude other mutations, preserve uncertainty, and fence deletion", async () => {
  const db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  try {
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
      await db.exec(await readFile(new URL(file, dir), "utf8"));
    await db.exec(`insert into "user" ("id","name","email","emailVerified") values
      ('a','A','a@example.test',true),('b','B','b@example.test',true)`);
    const sql = {
      query: async <T>(query: string, args?: unknown[]) => (await db.query<T>(query, args)).rows,
    };
    await assert.rejects(
      withBillingOperation(sql, "absent", "checkout", async () => assert.fail("absent owner")),
      { message: BILLING_BUSY },
    );
    await withBillingOperation(sql, "a", "checkout", async ({ id, uncertain, resolved }) => {
      assert.ok(id);
      for (const kind of ["checkout", "change", "delete"] as const)
        await assert.rejects(
          withBillingOperation(sql, "a", kind, async () => assert.fail("same owner")),
          { message: BILLING_BUSY },
        );
      await withBillingOperation(sql, "b", "change", async () => undefined);
      uncertain();
      await sql.query(
        "update user_settings set billing_checkout_txn='txn' where user_id='a' and billing_operation_id=$1",
        [id],
      );
      resolved();
    });
    await assert.rejects(
      withBillingOperation(sql, "a", "checkout", async ({ uncertain }) => {
        uncertain();
        throw new Error("ambiguous provider timeout");
      }),
      /ambiguous provider timeout/,
    );
    // No expiry or automatic retry after an outcome that may have charged.
    await db.exec(
      "update user_settings set billing_operation_started_at=now()-interval '7 days' where user_id='a'",
    );
    await assert.rejects(
      withBillingOperation(sql, "a", "delete", async () => assert.fail("unknown payment")),
      { message: BILLING_BUSY },
    );
    // Simulate operator reconciliation in the disposable fixture only.
    await db.exec(
      "update user_settings set billing_operation_id=null,billing_operation_kind=null,billing_operation_started_at=null where user_id='a'",
    );
    await withBillingOperation(sql, "a", "delete", async ({ id }) => {
      await assert.rejects(
        db.query("select * from aperture_prepare_claimed_account_deletion($1,$2)", ["a", "wrong"]),
        /claim has changed/,
      );
      // Webhooks use this guard to avoid changing billing mid-deletion.
      const webhook = await sql.query(
        "update user_settings set billing_subscription_id='late' where user_id='a' and billing_operation_kind is distinct from 'delete' returning user_id",
      );
      assert.deepEqual(webhook, []);
      await assert.rejects(
        db.query("select * from aperture_purge_claimed_account($1,$2)", ["a", id]),
        /journal authorization is required/,
      );
      await db.query("select * from aperture_prepare_claimed_account_deletion($1,$2)", ["a", id]);
      await db.query(
        "select * from aperture_complete_journaled_account_deletion($1,$2,'local-preview',0,0)",
        ["a", id],
      );
    });
    assert.equal((await db.query("select * from user_settings where user_id='a'")).rows.length, 0);
    assert.deepEqual((await db.query("select aperture_account_deleted('a') as deleted")).rows, [
      { deleted: true },
    ]);
    assert.equal((await db.query("select * from user_settings where user_id='b'")).rows.length, 1);
  } finally {
    await db.close();
  }
});
