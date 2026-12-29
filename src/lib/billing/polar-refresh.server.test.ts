import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, beforeEach, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { refreshFromPolar } from "./polar-refresh.server.ts";
import { effectivePlan, type StoredBilling } from "./subscription.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-02-02T10:00:00Z");
const at = (days: number) => new Date(NOW + days * DAY).toISOString();
const TOKEN = "polar_oat_" + "test";
const ENV = {
  APERTURE_DEPLOYMENT_MODE: "hosted",
  APERTURE_BILLING_PROVIDER: "polar",
  POLAR_ENVIRONMENT: "sandbox",
  POLAR_ACCESS_TOKEN: TOKEN,
  POLAR_WEBHOOK_SECRET: "whsec_" + Buffer.alloc(32, 7).toString("base64"),
  POLAR_PRODUCT_PRO: "prod_pro",
  POLAR_PRODUCT_TEAM: "prod_team",
};

type Query = { query: <T>(text: string, params?: unknown[]) => Promise<{ rows: T[] }> };

function wrapSql(db: Query): Sql {
  const query = async <T>(text: string, params: unknown[] = []) =>
    (await db.query<T>(text, params)).rows;
  const sql = (strings: TemplateStringsArray, ...values: unknown[]) =>
    query(
      strings.reduce((text, part, i) => `${text}$${i}${part}`),
      values,
    );
  return Object.assign(sql, { query }) as unknown as Sql;
}

describe("refreshFromPolar", () => {
  let db: PGlite;
  let people = 0;
  let me: string;
  let polar: Record<string, unknown>[];
  let asked: string[];

  before(async () => {
    db = new PGlite();
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      await db.exec(await readFile(new URL(file, dir), "utf8"));
    }
  });
  after(() => db.close());
  beforeEach(async () => {
    polar = [];
    asked = [];
    me = `user_${(people += 1)}`;
    await db.query(
      `insert into "user"("id","name","email","emailVerified") values ($1,'Test',$1 || '@b.test',true)`,
      [me],
    );
    await db.query("insert into user_settings(user_id) values ($1)", [me]);
  });

  /** What Polar's API says about one subscription. */
  const subscription = (over: Record<string, unknown> = {}) => ({
    id: `sub_${me}`,
    customer_id: "cus_1",
    product_id: "prod_pro",
    status: "active",
    recurring_interval: "month",
    current_period_end: at(28),
    cancel_at_period_end: false,
    canceled_at: null,
    created_at: at(-2),
    modified_at: at(-1),
    customer: { id: "cus_1", external_id: "someone_else" },
    metadata: { aperture_user_id: me },
    ...over,
  });
  /** Polar as it is: one by its id, or those whose metadata name the account. */
  const answer: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(init?.method ?? "GET", "GET", "it only reads");
    assert.equal(url.origin, "https://sandbox-api.polar.sh");
    assert.equal(new Headers(init?.headers).get("authorization"), `Bearer ${TOKEN}`);
    asked.push(url.pathname);
    const one = url.pathname.match(/^\/v1\/subscriptions\/(.+)$/)?.[1];
    if (one) {
      const found = polar.find((sub) => sub.id === one);
      return found ? Response.json(found) : new Response("{}", { status: 404 });
    }
    assert.equal(url.searchParams.get("metadata[aperture_user_id]"), me);
    return Response.json({ items: polar, pagination: { total_count: polar.length, max_page: 1 } });
  };
  const refresh = (extra: Parameters<typeof refreshFromPolar>[1] = {}) =>
    refreshFromPolar(me, {
      env: ENV,
      sql: wrapSql(db),
      withTransaction: (run) => db.transaction((tx) => run(wrapSql(tx))),
      fetch: answer,
      now: () => NOW,
      ...extra,
    });
  const stored = async () =>
    (await db.query<StoredBilling>("select * from user_settings where user_id=$1", [me])).rows[0];
  const plan = async () => effectivePlan(await stored(), NOW);

  it("finds a payment whose notice never came, once", async (t) => {
    t.mock.method(console, "warn", () => {});
    polar = [subscription()];
    assert.equal(await refresh(), true);
    assert.equal(await plan(), "pro");
    assert.equal((await stored())?.billing_subscription_id, `sub_${me}`);
    assert.equal(await refresh(), false);
  });

  it("finds a renewal and an end that never came", async (t) => {
    t.mock.method(console, "warn", () => {});
    polar = [subscription({ current_period_end: at(-9), modified_at: at(-39) })];
    assert.equal(await refresh(), true);
    assert.equal(await plan(), "hobby", "its period is over");

    polar = [subscription({ modified_at: at(-9) })];
    assert.equal(await refresh(), true);
    assert.equal(await plan(), "pro");

    polar = [subscription({ status: "canceled", canceled_at: at(-1), modified_at: at(-0.5) })];
    assert.equal(await refresh(), true);
    assert.equal(await plan(), "hobby");
    // The one bought after it.
    polar.unshift(subscription({ id: "sub_next", product_id: "prod_team" }));
    assert.equal(await refresh(), true);
    assert.equal(await plan(), "team");
  });

  it("takes nothing that belongs to another account, or has ended elsewhere", async () => {
    polar = [
      subscription({ metadata: { aperture_user_id: "somebody" } }),
      subscription({ metadata: {} }),
      subscription({ product_id: "prod_other" }),
      subscription({ status: "canceled" }),
      { id: 7 },
    ];
    assert.equal(await refresh(), false);
    assert.equal((await stored())?.billing_subscription_id, null);
  });

  it("leaves a second live subscription alone, and says so in the log", async (t) => {
    const log = t.mock.method(console, "error", () => {});
    t.mock.method(console, "warn", () => {});
    polar = [subscription()];
    await refresh();
    polar.push(subscription({ id: "sub_second", product_id: "prod_team" }));
    assert.equal(await refresh(), false);
    assert.equal((await stored())?.billing_subscription_id, `sub_${me}`);
    assert.deepEqual(
      log.mock.calls.map((call) => call.arguments[1]),
      ["sub_second"],
    );
  });

  it("changes nothing while the account is being deleted, or once it is gone", async () => {
    polar = [subscription()];
    await db.query(
      `update user_settings set billing_operation_kind='delete', billing_operation_id='op',
       billing_operation_started_at=now() where user_id=$1`,
      [me],
    );
    assert.equal(await refresh(), false);
    assert.equal((await stored())?.billing_subscription_id, null);

    await db.query("select * from aperture_purge_account($1)", [me]);
    asked = [];
    assert.equal(await refresh(), false);
    assert.deepEqual(asked, []);
  });

  it("asks nobody without Polar's settings, and an odd answer changes nothing", async (t) => {
    const log = t.mock.method(console, "error", () => {});
    for (const without of [
      { APERTURE_DEPLOYMENT_MODE: "" },
      { APERTURE_BILLING_PROVIDER: "paddle" },
      { POLAR_ACCESS_TOKEN: "" },
      { VITE_AUTH_ENABLED: "false" },
    ]) {
      assert.equal(await refresh({ env: { ...ENV, ...without } }), false);
    }
    assert.deepEqual(asked, []);

    for (const odd of [
      async () => new Response(TOKEN, { status: 403 }),
      async () => new Response("<html>"),
      async () => Response.json({ items: "none" }),
      async () => Response.json(null),
      async () => {
        throw new TypeError("fetch failed");
      },
    ]) {
      assert.equal(await refresh({ fetch: odd }), false);
    }
    assert.equal(log.mock.callCount(), 0);

    // A database that is away must not keep the checkout behind it from answering.
    const away = (async () => {
      throw new Error("away");
    }) as unknown as Sql;
    assert.equal(await refresh({ sql: away }), false);
    assert.equal(log.mock.callCount(), 1);
  });
});
