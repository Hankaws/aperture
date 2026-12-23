import assert from "node:assert/strict";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { founderAllowed, founderSnapshot } from "./founder.server.ts";

test("founder access requires an explicit authenticated account", () => {
  assert.ok(founderAllowed("owner", "owner", "true"));
  for (const id of ["", "dev-user", "visitor:00000000-0000-4000-8000-000000000000"])
    assert.equal(founderAllowed(id, id, "true"), false);
  assert.equal(founderAllowed("owner", undefined, "true"), false);
  assert.equal(founderAllowed("owner", "owner", "false"), false);
  assert.equal(founderAllowed("other", "owner", "true"), false);
});

test("forecast counts unique renewing monthly seats and returns only aggregates", async () => {
  const pg = new PGlite();
  try {
    await pg.exec(`
 create table billing_orgs(id text,seats int);
 create table user_settings(user_id text,plan text,billing_subscription_id text,billing_status text,
 billing_interval text default 'monthly',billing_period_end timestamptz default now()+interval '10 days',
 billing_cancel_at timestamptz,billing_checkout_txn text,billing_checkout_at timestamptz,
 billing_org_id text,billing_operation_id text,billing_operation_started_at timestamptz);
 create table founding_slots(plan text,user_id text,operation_id text,checkout_id text);
 insert into billing_orgs values ('private-org',3);
 insert into user_settings(user_id,plan,billing_subscription_id,billing_status) values
 ('private-owner','team','private-s','active'),('p','pro','ps','active'),('d','pro','ds','past_due'),
 ('a','pro','same','active'),('b','pro','same','active'),('manual','team',null,null),
 ('expired','team','old','active'),('stop','pro','end','active'),('annual','pro','yr','active');
 update user_settings set billing_org_id='private-org' where user_id='private-owner';
 update user_settings set billing_interval='yearly' where user_id='annual';
 update user_settings set billing_period_end=now() where user_id='expired';
 update user_settings set billing_cancel_at=now()+interval '1 day' where user_id='stop';
 update user_settings set billing_checkout_txn='private-txn',billing_checkout_at=now()-interval '2 days' where user_id='manual';
 update user_settings set billing_operation_id='private-op' where user_id='a';
 insert into founding_slots values ('pro',null,null,null),('pro','a','private-op',null),
 ('team','private-owner','o','private-id'),('team','manual','x','private-txn');
 `);
    const result = await founderSnapshot({
      query: async <T>(sql: string, args: unknown[]) => (await pg.query<T>(sql, args)).rows,
    });
    const [pro, team] = result.plans;
    assert.deepEqual(
      [pro!.active, pro!.lower, pro!.upper, pro!.due, pro!.ending, pro!.excluded],
      [1, 12, 12, 1, 1, 1],
    );
    assert.deepEqual(
      [team!.active, team!.seats, team!.lower, team!.upper, team!.excluded],
      [1, 3, 57, 87, 1],
    );
    assert.deepEqual(
      [pro!.available, pro!.review, team!.pending, team!.idle, result.stalled, result.duplicates],
      [1, 1, 1, 1, 1, 1],
    );
    assert.ok(!JSON.stringify(result).includes("private-"));
  } finally {
    await pg.close();
  }
});
