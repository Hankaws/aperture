import { PGlite } from "@electric-sql/pglite";
import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  verifyDiscount,
  foundingInventory,
  abandonFounding,
  foundingOffer,
  verifyFoundingPrice,
  reserveFounding,
  attachFounding,
  releaseCanceledFounding,
  hasFoundingCheckout,
} from "./founding.ts";

test("monthly founding prices use 12 recurring per-unit reductions on one USD price", () => {
  for (const [plan, list, amount] of [
    ["pro", "1200", "300"],
    ["team", "2900", "1000"],
  ] as const) {
    const offer = foundingOffer(plan, "monthly", "pri_test")!;
    assert.deepEqual(offer.discount, {
      description: "Aperture founding " + (plan === "pro" ? "Pro" : "Team"),
      type: "flat_per_seat",
      amount,
      recur: true,
      maximum_recurring_intervals: 12,
      restrict_to: ["pri_test"],
    });
    const price = {
      id: "pri_test",
      status: "active",
      billing_cycle: { interval: "month", frequency: 1 },
      unit_price: { currency_code: "USD", amount: list },
    };
    verifyFoundingPrice(price, offer);
    for (const change of [
      { id: "wrong" },
      { status: "archived" },
      { unit_price: { currency_code: "EUR", amount: list } },
      { billing_cycle: { interval: "year", frequency: 1 } },
      { trial_period: {} },
      { unit_price_overrides: [{}] },
      { unit_price: { currency_code: "USD", amount: "9999" } },
    ])
      assert.throws(() => verifyFoundingPrice({ ...price, ...change }, offer));
    assert.throws(() => foundingOffer(plan, "yearly", "pri_test"));
  }
});
test("founding inventory is independent, owner-bound and released only for matching cancellations", async () => {
  const pg = new PGlite();
  await pg.exec(
    "create function aperture_account_deleted(text) returns boolean language sql as 'select false'",
  );
  try {
    await pg.exec(
      "create table user_settings(user_id text primary key,billing_operation_id text,billing_checkout_txn text,billing_subscription_id text,billing_status text); insert into user_settings(user_id,billing_operation_id) select 'u'||n,'op'||n from generate_series(1,51) n;",
    );
    await pg.exec(
      await readFile(
        new URL("../../../migrations/0053_founding_slots.sql", import.meta.url),
        "utf8",
      ),
    );
    const db = {
      query: async <T>(sql: string, args: unknown[]) => (await pg.query<T>(sql, args)).rows,
    };
    const claim = (n: number) => ({ userId: "u" + n, operationId: "op" + n, plan: "pro" as const });
    await assert.rejects(reserveFounding(db, { ...claim(1), operationId: "stale" }));
    for (let i = 1; i <= 50; i++) await reserveFounding(db, claim(i));
    await assert.rejects(reserveFounding(db, claim(51)));
    await attachFounding(db, claim(1), "txn1");
    await releaseCanceledFounding(db, "u2", "txn1");
    await releaseCanceledFounding(db, "u1", "other");
    assert.ok(await hasFoundingCheckout(db, "u1", "pro", "txn1"));
    await pg.exec("update user_settings set billing_checkout_txn='txn1' where user_id='u1'");
    assert.deepEqual((await foundingInventory(db, null)).pro, { available: 0, pending: null });
    assert.equal((await foundingInventory(db, "u2")).pro.pending, null);
    assert.equal((await foundingInventory(db, "u1")).team.available, 50);
    let calls = 0;
    const cancel = async () => {
      calls++;
    };
    await assert.rejects(abandonFounding(db, "u2", "txn1", cancel));
    await assert.rejects(abandonFounding(db, "u1", "old", cancel));
    assert.equal(calls, 0);
    await assert.rejects(
      abandonFounding(db, "u1", "txn1", async () => {
        throw new Error("timeout");
      }),
    );
    assert.equal((await foundingInventory(db, "u1")).pro.pending, "txn1");
    await abandonFounding(db, "u1", "txn1", cancel);
    assert.equal((await foundingInventory(db, null)).pro.available, 1);
    await assert.rejects(abandonFounding(db, "u1", "txn1", cancel));
    assert.equal(calls, 1);
    await assert.rejects(reserveFounding(db, claim(2)));
    await reserveFounding(db, claim(51));
    await pg.exec("delete from user_settings where user_id='u2'");
    await assert.rejects(reserveFounding(db, claim(1)));
    await reserveFounding(db, { ...claim(1), plan: "team" });
  } finally {
    await pg.close();
  }
});

test("a list-price or single-payment response cannot be shown as a founding checkout", () => {
  const offer = foundingOffer("pro", "monthly", "pri_1")!;
  const discount = { ...offer.discount, currency_code: "USD" };
  const txn = {
    currency_code: "USD",
    items: [{ price: { id: "pri_1" }, quantity: 1 }],
    discount,
    details: { totals: { discount: "300" } },
  };
  verifyDiscount(txn, offer);
  for (const data of [
    { ...txn, items: [] },
    { ...txn, discount: {} },
    { ...txn, details: {} },
    { ...txn, discount: { ...discount, recur: false } },
    { ...txn, discount: { ...discount, maximum_recurring_intervals: 1 } },
  ])
    assert.throws(() => verifyDiscount(data, offer));
});
