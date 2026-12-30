import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql, TransactionRunner } from "../db.ts";
import { RuntimeDatabaseUnavailableError } from "../runtime-database.ts";
import { polarBillingConfig } from "./polar-config.ts";
import { cancelPolarSubscription, handlePolarWebhookRequest } from "./polar-webhook.server.ts";
import { effectivePlan, type BillingRow } from "./subscription.ts";

const RAW_KEY = Buffer.from("0123456789abcdef0123456789abcdef");
const SECRET = "whsec_" + RAW_KEY.toString("base64");
const NOW_SEC = 1_770_000_000;
const NOW_MS = NOW_SEC * 1000;

function polarEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    APERTURE_DEPLOYMENT_MODE: "hosted",
    APERTURE_BILLING_PROVIDER: "polar",
    POLAR_ENVIRONMENT: "sandbox",
    POLAR_ACCESS_TOKEN: "polar_oat_test",
    POLAR_WEBHOOK_SECRET: SECRET,
    POLAR_PRODUCT_PRO: "prod_pro",
    POLAR_PRODUCT_TEAM: "prod_team",
    ...extra,
  };
}

function signedRequest(
  body: string,
  opts: { deliveryId?: string; timestamp?: number; key?: Buffer; headers?: Headers } = {},
): Request {
  const deliveryId = opts.deliveryId ?? "msg_1";
  const timestamp = opts.timestamp ?? NOW_SEC;
  const key = opts.key ?? RAW_KEY;
  const sig = createHmac("sha256", key)
    .update(`${deliveryId}.${timestamp}.${body}`)
    .digest("base64");
  const headers =
    opts.headers ??
    new Headers({
      "content-type": "application/json",
      "webhook-id": deliveryId,
      "webhook-timestamp": String(timestamp),
      "webhook-signature": `v1,${sig}`,
    });
  return new Request("https://aperture.test/api/billing/polar/webhook", {
    method: "POST",
    headers,
    body,
  });
}

function subscriptionPayload(overrides: Record<string, unknown> = {}): string {
  const base = {
    type: "subscription.updated",
    timestamp: "2026-02-02T10:00:00Z",
    data: {
      id: "sub_1",
      customer_id: "cus_1",
      product_id: "prod_pro",
      status: "active",
      recurring_interval: "month",
      current_period_end: "2026-03-02T10:00:00Z",
      cancel_at_period_end: false,
      canceled_at: null,
      created_at: "2026-02-01T10:00:00Z",
      modified_at: "2026-02-02T10:00:00Z",
      customer: {
        id: "cus_1",
        external_id: "user_1",
      },
      ...(overrides.data as Record<string, unknown> | undefined),
    },
  };
  if (typeof overrides.type === "string") base.type = overrides.type;
  if (typeof overrides.timestamp === "string") base.timestamp = overrides.timestamp;
  return JSON.stringify(base);
}

function wrapSql(queryFn: <T>(text: string, params: unknown[]) => Promise<T[]>): Sql {
  const sql = (async <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> => {
    let text = strings[0];
    for (let i = 0; i < values.length; i += 1) text += `$${i + 1}${strings[i + 1]}`;
    return queryFn<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    queryFn<T>(text, params);
  return sql;
}

async function openMigratedDb(): Promise<{
  db: PGlite;
  withTx: TransactionRunner;
  seedUser: (userId: string) => Promise<void>;
  readBilling: (userId: string) => Promise<BillingRow & { billing_event_at: Date | null }>;
  readDeliveries: () => Promise<
    Array<{ delivery_id: string; outcome: string; event_type: string }>
  >;
}> {
  const db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(await readFile(new URL(file, dir), "utf8"));
  }
  const withTx: TransactionRunner = (fn) =>
    db.transaction((tx) =>
      fn(
        wrapSql(async <T>(text: string, params: unknown[]) => {
          const res = await tx.query<T>(text, params);
          return res.rows;
        }),
      ),
    );
  const seedUser = async (userId: string) => {
    await db.query(
      `insert into "user" ("id","name","email","emailVerified") values ($1,'Test',$1 || '@example.test',true)`,
      [userId],
    );
    await db.query("insert into user_settings(user_id) values ($1)", [userId]);
  };
  const readBilling = async (userId: string) => {
    const res = await db.query<BillingRow & { billing_event_at: Date | null }>(
      `select plan, billing_subscription_id, billing_status, billing_period_end,
              billing_cancel_at, billing_past_due_since, billing_event_at
       from user_settings where user_id = $1`,
      [userId],
    );
    return res.rows[0];
  };
  const readDeliveries = async () => {
    const res = await db.query<{ delivery_id: string; outcome: string; event_type: string }>(
      "select delivery_id, outcome, event_type from billing_webhook_deliveries order by delivery_id",
    );
    return res.rows;
  };
  return { db, withTx, seedUser, readBilling, readDeliveries };
}

describe("handlePolarWebhookRequest — fail-closed guards", () => {
  it("fails closed with 503 when Polar provider is not active or config is missing", async () => {
    const req = signedRequest(subscriptionPayload());
    const offRes = await handlePolarWebhookRequest(req, { env: {} });
    assert.equal(offRes.status, 503);

    const wrongProvider = await handlePolarWebhookRequest(signedRequest(subscriptionPayload()), {
      env: polarEnv({ APERTURE_BILLING_PROVIDER: "paddle" }),
    });
    assert.equal(wrongProvider.status, 503);

    const missingSecret = await handlePolarWebhookRequest(signedRequest(subscriptionPayload()), {
      env: polarEnv({ POLAR_WEBHOOK_SECRET: "" }),
    });
    assert.equal(missingSecret.status, 503);
  });

  it("rejects missing, invalid, and expired signatures with 401 without touching the DB", async () => {
    let txCalled = false;
    const withTx: TransactionRunner = async () => {
      txCalled = true;
      throw new Error("should not run");
    };
    const body = subscriptionPayload();

    const missingHeaders = await handlePolarWebhookRequest(
      new Request("https://aperture.test/api/billing/polar/webhook", { method: "POST", body }),
      { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
    );
    assert.equal(missingHeaders.status, 401);

    const wrongKey = await handlePolarWebhookRequest(
      signedRequest(body, { key: Buffer.from("fedcba9876543210fedcba9876543210") }),
      { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
    );
    assert.equal(wrongKey.status, 401);

    const expired = await handlePolarWebhookRequest(
      signedRequest(body, { timestamp: NOW_SEC - 301 }),
      { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
    );
    assert.equal(expired.status, 401);

    assert.equal(txCalled, false);
  });

  it("rejects oversized bodies with 413 and malformed JSON with 400", async () => {
    const huge = "x".repeat(1_000_005);
    const tooLarge = await handlePolarWebhookRequest(signedRequest(huge), {
      env: polarEnv(),
      now: () => NOW_MS,
    });
    assert.equal(tooLarge.status, 413);

    const badJson = await handlePolarWebhookRequest(signedRequest("{not-json"), {
      env: polarEnv(),
      now: () => NOW_MS,
    });
    assert.equal(badJson.status, 400);
  });

  it("returns 503 cleanly when the runtime database guard blocks access", async () => {
    const res = await handlePolarWebhookRequest(signedRequest(subscriptionPayload()), {
      env: polarEnv(),
      now: () => NOW_MS,
      withTransaction: async () => {
        throw new RuntimeDatabaseUnavailableError();
      },
    });
    assert.equal(res.status, 503);
  });
});

describe("handlePolarWebhookRequest — atomic transitions & idempotency (PGLite)", () => {
  it("applies a valid subscription event once and treats duplicate deliveries as 200 no-ops", async () => {
    const { db, withTx, seedUser, readBilling, readDeliveries } = await openMigratedDb();
    try {
      await seedUser("user_1");
      const body = subscriptionPayload();

      const first = await handlePolarWebhookRequest(signedRequest(body, { deliveryId: "msg_1" }), {
        env: polarEnv(),
        withTransaction: withTx,
        now: () => NOW_MS,
      });
      assert.equal(first.status, 200);
      assert.deepEqual(await first.json(), { ok: true, applied: true });

      const billing = await readBilling("user_1");
      assert.equal(billing.plan, "pro");
      assert.equal(billing.billing_subscription_id, "sub_1");
      assert.equal(billing.billing_status, "active");
      assert.equal(effectivePlan(billing, Date.parse("2026-02-15T00:00:00Z")), "pro");

      // Replay exact same delivery ID: idempotent 200 no-op
      const replay = await handlePolarWebhookRequest(signedRequest(body, { deliveryId: "msg_1" }), {
        env: polarEnv(),
        withTransaction: withTx,
        now: () => NOW_MS,
      });
      assert.equal(replay.status, 200);
      assert.deepEqual(await replay.json(), { ok: true, applied: false, duplicate: true });

      assert.deepEqual(await readDeliveries(), [
        { delivery_id: "msg_1", outcome: "applied", event_type: "subscription.updated" },
      ]);
    } finally {
      await db.close();
    }
  });

  it("ignores stale out-of-order events and applies newer cancellations cleanly", async () => {
    const { db, withTx, seedUser, readBilling, readDeliveries } = await openMigratedDb();
    try {
      await seedUser("user_1");
      const newer = subscriptionPayload({
        data: { modified_at: "2026-02-05T10:00:00Z", status: "active" },
      });
      const older = subscriptionPayload({
        data: { modified_at: "2026-02-03T10:00:00Z", status: "past_due" },
      });
      const revoked = subscriptionPayload({
        type: "subscription.revoked",
        data: {
          modified_at: "2026-02-06T10:00:00Z",
          status: "revoked",
          canceled_at: "2026-02-06T10:00:00Z",
        },
      });

      const r1 = await handlePolarWebhookRequest(signedRequest(newer, { deliveryId: "msg_1" }), {
        env: polarEnv(),
        withTransaction: withTx,
        now: () => NOW_MS,
      });
      assert.deepEqual(await r1.json(), { ok: true, applied: true });

      const r2 = await handlePolarWebhookRequest(signedRequest(older, { deliveryId: "msg_2" }), {
        env: polarEnv(),
        withTransaction: withTx,
        now: () => NOW_MS,
      });
      assert.deepEqual(await r2.json(), { ok: true, applied: false, reason: "stale" });
      assert.equal((await readBilling("user_1")).billing_status, "active");

      const r3 = await handlePolarWebhookRequest(signedRequest(revoked, { deliveryId: "msg_3" }), {
        env: polarEnv(),
        withTransaction: withTx,
        now: () => NOW_MS,
      });
      assert.deepEqual(await r3.json(), { ok: true, applied: true });
      const finalBilling = await readBilling("user_1");
      assert.equal(finalBilling.billing_status, "canceled");
      assert.equal(effectivePlan(finalBilling, Date.parse("2026-02-15T00:00:00Z")), "hobby");

      assert.deepEqual(
        (await readDeliveries()).map((d) => [d.delivery_id, d.outcome]),
        [
          ["msg_1", "applied"],
          ["msg_2", "stale"],
          ["msg_3", "applied"],
        ],
      );
    } finally {
      await db.close();
    }
  });

  it("rejects anonymous/visitor owners, unknown products, and missing accounts without creating phantom rows", async () => {
    const { db, withTx, readDeliveries } = await openMigratedDb();
    try {
      const visitorBody = subscriptionPayload({
        data: {
          customer: { id: "cus_1", external_id: "visitor:00000000-0000-4000-8000-000000000000" },
        },
      });
      const unknownProdBody = subscriptionPayload({
        data: { product_id: "prod_unknown" },
      });
      const missingUserBody = subscriptionPayload({
        data: { customer: { id: "cus_1", external_id: "user_missing" } },
      });

      const r1 = await handlePolarWebhookRequest(
        signedRequest(visitorBody, { deliveryId: "msg_v" }),
        { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
      );
      assert.deepEqual(await r1.json(), { ok: true, applied: false, reason: "disallowed_owner" });

      const r2 = await handlePolarWebhookRequest(
        signedRequest(unknownProdBody, { deliveryId: "msg_u" }),
        { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
      );
      assert.deepEqual(await r2.json(), { ok: true, applied: false, reason: "unknown_product" });

      const r3 = await handlePolarWebhookRequest(
        signedRequest(missingUserBody, { deliveryId: "msg_m" }),
        { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
      );
      assert.deepEqual(await r3.json(), { ok: true, applied: false, reason: "missing_account" });

      const settingsCount = await db.query<{ count: string }>(
        "select count(*) as count from user_settings",
      );
      assert.equal(Number(settingsCount.rows[0].count), 0);
      assert.deepEqual(
        (await readDeliveries()).map((d) => [d.delivery_id, d.outcome]),
        [
          ["msg_m", "missing_account"],
          ["msg_u", "ignored:unknown_product"],
          ["msg_v", "ignored:disallowed_owner"],
        ],
      );
    } finally {
      await db.close();
    }
  });

  it("a payment reaches the account that started it, whichever customer Polar keeps it under", async () => {
    const { db, withTx, seedUser, readBilling, readDeliveries } = await openMigratedDb();
    try {
      await seedUser("user_1");
      // The same email address bought for this account before. It is gone since.
      await seedUser("user_before");
      await db.query("select * from aperture_purge_account($1)", ["user_before"]);
      const cancelled: string[] = [];
      const send = (deliveryId: string, data: Record<string, unknown>) =>
        handlePolarWebhookRequest(
          signedRequest(
            subscriptionPayload({
              data: {
                customer: { id: "cus_1", external_id: "user_before" },
                metadata: { aperture_user_id: "user_1", aperture_plan: "pro" },
                ...data,
              },
            }),
            { deliveryId },
          ),
          {
            env: polarEnv(),
            withTransaction: withTx,
            now: () => NOW_MS,
            cancelSubscription: async (_config, id) => void cancelled.push(id),
          },
        );

      assert.deepEqual(await (await send("msg_paid", {})).json(), { ok: true, applied: true });
      assert.equal(effectivePlan(await readBilling("user_1"), NOW_MS), "pro");
      assert.deepEqual(cancelled, []);

      // A pause ends the plan, and going on brings it back.
      const later = (hour: number) => ({ modified_at: `2026-02-02T${hour}:00:00Z` });
      await send("msg_paused", { status: "paused", ...later(11) });
      assert.equal(effectivePlan(await readBilling("user_1"), NOW_MS), "hobby");
      await send("msg_resumed", later(12));
      assert.equal(effectivePlan(await readBilling("user_1"), NOW_MS), "pro");
      assert.deepEqual(
        (await readDeliveries()).map((row) => row.outcome),
        ["applied", "applied", "applied"],
      );
    } finally {
      await db.close();
    }
  });

  it("the team its payer owns has as many seats as are paid for", async () => {
    const { db, withTx, seedUser, readBilling } = await openMigratedDb();
    try {
      for (const id of ["user_1", "user_2"]) await seedUser(id);
      // user_1 owns a team, and is what pays for it. user_2 owns another one.
      await db.exec(`
        insert into billing_orgs (id, seats) values ('org_1', 2), ('org_2', 2);
        insert into billing_org_members (org_id, user_id, role)
          values ('org_1', 'user_1', 'owner'), ('org_2', 'user_2', 'owner');
      `);
      const send = async (hour: number, seats: unknown, product_id = "prod_team") => {
        const response = await handlePolarWebhookRequest(
          signedRequest(
            subscriptionPayload({
              data: { seats, product_id, modified_at: `2026-02-02T${hour}:00:00Z` },
            }),
            { deliveryId: `msg_seats_${hour}` },
          ),
          { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
        );
        assert.deepEqual(await response.json(), { ok: true, applied: true });
        const { rows } = await db.query<{ billing_seats: number | null; seats: number }>(
          `select s.billing_seats, o.seats from user_settings s, billing_orgs o
            where s.user_id = 'user_1' and o.id = 'org_1'`,
        );
        return rows[0];
      };
      assert.deepEqual(await send(11, 5), { billing_seats: 5, seats: 5 });
      assert.deepEqual(await send(12, 3), { billing_seats: 3, seats: 3 });
      // Nobody loses what they paid for over a count that makes no sense.
      assert.deepEqual(await send(13, "many"), { billing_seats: null, seats: 3 });
      assert.equal(effectivePlan(await readBilling("user_1"), NOW_MS), "team");
      // Pro has no seats.
      assert.deepEqual(await send(14, 4, "prod_pro"), { billing_seats: null, seats: 3 });
      const other = await db.query("select seats from billing_orgs where id = 'org_2'");
      assert.deepEqual(other.rows, [{ seats: 2 }]);
      // Its log tells of the two that changed it, and of nobody who did.
      const log = await db.query(
        "select org_id, action, actor_id, before_value, after_value from billing_org_events order by id",
      );
      const line = { org_id: "org_1", action: "seats_paid", actor_id: null };
      assert.deepEqual(log.rows, [
        { ...line, before_value: "2", after_value: "5" },
        { ...line, before_value: "5", after_value: "3" },
      ]);
    } finally {
      await db.close();
    }
  });

  it("says in the log when a payment changed nothing", async (t) => {
    const { db, withTx } = await openMigratedDb();
    const log = t.mock.method(console, "error", () => {});
    const send = async (body: string, deliveryId: string) => {
      const response = await handlePolarWebhookRequest(signedRequest(body, { deliveryId }), {
        env: polarEnv(),
        withTransaction: withTx,
        now: () => NOW_MS,
      });
      // Polar turns an address off that keeps refusing.
      assert.equal(response.status, 200);
      const said = log.mock.calls.map((call) => call.arguments.slice(1));
      log.mock.resetCalls();
      return said;
    };
    const type = "subscription.updated";
    try {
      assert.deepEqual(
        await send(subscriptionPayload({ data: { product_id: "prod_other" } }), "msg_a"),
        [["unknown_product", type, "msg_a"]],
      );
      assert.deepEqual(
        await send(subscriptionPayload({ data: { customer: { id: "cus_1" } } }), "msg_b"),
        [["missing_owner", type, "msg_b"]],
      );
      assert.deepEqual(await send(subscriptionPayload(), "msg_c"), [
        ["missing_account", type, "msg_c"],
      ]);
      // An order is told about too, beside its subscription.
      assert.deepEqual(await send(subscriptionPayload({ type: "order.paid" }), "msg_d"), []);
    } finally {
      await db.close();
    }
  });

  it("rolls back the delivery receipt when account deletion is in progress (503) so retries succeed", async () => {
    const { db, withTx, seedUser, readBilling, readDeliveries } = await openMigratedDb();
    try {
      await seedUser("user_1");
      await db.query(
        `update user_settings
         set billing_operation_id = 'op_del', billing_operation_kind = 'delete', billing_operation_started_at = now()
         where user_id = 'user_1'`,
      );

      const body = subscriptionPayload();
      const blocked = await handlePolarWebhookRequest(
        signedRequest(body, { deliveryId: "msg_retry" }),
        { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
      );
      assert.equal(blocked.status, 503);
      // Receipt MUST have been rolled back!
      assert.deepEqual(await readDeliveries(), []);

      // Clear the deletion claim and retry the exact same delivery ID
      await db.query(
        `update user_settings
         set billing_operation_id = null, billing_operation_kind = null, billing_operation_started_at = null
         where user_id = 'user_1'`,
      );
      const retried = await handlePolarWebhookRequest(
        signedRequest(body, { deliveryId: "msg_retry" }),
        { env: polarEnv(), withTransaction: withTx, now: () => NOW_MS },
      );
      assert.equal(retried.status, 200);
      assert.deepEqual(await retried.json(), { ok: true, applied: true });
      assert.equal((await readBilling("user_1")).plan, "pro");
      assert.equal((await readDeliveries()).length, 1);
    } finally {
      await db.close();
    }
  });

  it("honors the account deletion fence and cancels live subscriptions for deleted accounts", async () => {
    const { db, withTx, seedUser, readDeliveries } = await openMigratedDb();
    try {
      await seedUser("user_del");
      await db.query("select * from aperture_purge_account($1)", ["user_del"]);

      const cancelled: Array<{ subId: string; userId: string }> = [];
      let failCancel = true;
      const cancelStub = async (_cfg: unknown, subId: string, userId: string) => {
        if (failCancel) throw new Error("Polar API 503");
        cancelled.push({ subId, userId });
      };

      const body = subscriptionPayload({
        data: { id: "sub_del", customer: { id: "cus_1", external_id: "user_del" } },
      });

      // When cancellation fails, return 503 and roll back receipt
      const first = await handlePolarWebhookRequest(
        signedRequest(body, { deliveryId: "msg_del" }),
        {
          env: polarEnv(),
          withTransaction: withTx,
          now: () => NOW_MS,
          cancelSubscription: cancelStub,
        },
      );
      assert.equal(first.status, 503);
      assert.deepEqual(await readDeliveries(), []);

      // On retry when cancellation succeeds, record receipt and return 200 cancelled
      failCancel = false;
      const second = await handlePolarWebhookRequest(
        signedRequest(body, { deliveryId: "msg_del" }),
        {
          env: polarEnv(),
          withTransaction: withTx,
          now: () => NOW_MS,
          cancelSubscription: cancelStub,
        },
      );
      assert.equal(second.status, 200);
      assert.deepEqual(await second.json(), { ok: true, applied: false, cancelled: true });
      assert.deepEqual(cancelled, [{ subId: "sub_del", userId: "user_del" }]);
      assert.deepEqual(await readDeliveries(), [
        {
          delivery_id: "msg_del",
          outcome: "deleted_account_cancelled",
          event_type: "subscription.updated",
        },
      ]);
    } finally {
      await db.close();
    }
  });

  it("cancels a second concurrent live subscription without overwriting the active one", async () => {
    const { db, withTx, seedUser, readBilling } = await openMigratedDb();
    try {
      await seedUser("user_1");
      const sub1 = subscriptionPayload({ data: { id: "sub_1", product_id: "prod_pro" } });
      const sub2 = subscriptionPayload({ data: { id: "sub_2", product_id: "prod_team" } });
      const cancelled: string[] = [];

      const r1 = await handlePolarWebhookRequest(signedRequest(sub1, { deliveryId: "msg_1" }), {
        env: polarEnv(),
        withTransaction: withTx,
        now: () => NOW_MS,
      });
      assert.deepEqual(await r1.json(), { ok: true, applied: true });

      const r2 = await handlePolarWebhookRequest(signedRequest(sub2, { deliveryId: "msg_2" }), {
        env: polarEnv(),
        withTransaction: withTx,
        now: () => NOW_MS,
        cancelSubscription: async (_cfg, subId) => {
          cancelled.push(subId);
        },
      });
      assert.equal(r2.status, 200);
      assert.deepEqual(await r2.json(), { ok: true, applied: false, cancelled: true });
      assert.deepEqual(cancelled, ["sub_2"]);

      const stored = await readBilling("user_1");
      assert.equal(stored.billing_subscription_id, "sub_1");
      assert.equal(stored.plan, "pro");
    } finally {
      await db.close();
    }
  });
});

describe("cancelPolarSubscription", () => {
  const config = polarBillingConfig(polarEnv())!;

  it("ends only a subscription that names the account", async (t) => {
    let remote: Record<string, unknown> = {};
    const calls: string[] = [];
    t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
      calls.push(`${init.method} ${input.href}`);
      return init.method === "GET"
        ? Response.json({ id: "sub_1", status: "active", ...remote })
        : new Response(null, { status: 200 });
    });
    const at = "https://sandbox-api.polar.sh/v1/subscriptions/sub_1";
    const cancel = () => cancelPolarSubscription(config, "sub_1", "user_1");

    for (const mine of [
      { customer: { external_id: "another_account" }, metadata: { aperture_user_id: "user_1" } },
      { customer: { external_id: "user_1" } },
    ]) {
      remote = mine;
      await cancel();
      assert.deepEqual(calls.splice(0), [`GET ${at}`, `DELETE ${at}`]);
    }
    for (const other of [
      { customer: { external_id: "another_account" }, metadata: { aperture_user_id: "user_2" } },
      { customer: { external_id: null }, metadata: {} },
      {},
    ]) {
      remote = other;
      await assert.rejects(cancel, /owner mismatch/);
      assert.deepEqual(calls.splice(0), [`GET ${at}`]);
    }
  });
});
