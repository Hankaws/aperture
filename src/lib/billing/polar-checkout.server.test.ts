import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { ANONYMOUS_POOL_ID } from "../auth/visitor.ts";
import type { Sql } from "../db.ts";
import {
  createPolarCheckoutSession,
  createPolarPortalSession,
  initiatePolarCheckout,
  resolvePolarSalesConfig,
  validatePolarReturnUrl,
} from "./polar-checkout.server.ts";

const RAW_KEY = Buffer.from("0123456789abcdef0123456789abcdef");
const SECRET = "whsec_" + RAW_KEY.toString("base64");
const TOKEN = "polar_oat_super_secret_token_987654";
const NOW_MS = Date.parse("2026-02-02T10:00:00Z");
const FUTURE_ISO = "2026-02-02T11:00:00Z";
const PAST_ISO = "2026-02-02T09:00:00Z";

function polarSalesEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    APERTURE_DEPLOYMENT_MODE: "hosted",
    APERTURE_BILLING_PROVIDER: "polar",
    APERTURE_BILLING_ENABLED: "1",
    POLAR_ENVIRONMENT: "sandbox",
    POLAR_ACCESS_TOKEN: TOKEN,
    POLAR_WEBHOOK_SECRET: SECRET,
    POLAR_PRODUCT_PRO: "prod_pro",
    POLAR_PRODUCT_TEAM: "prod_team",
    BETTER_AUTH_URL: "https://aperture.test",
    ...extra,
  };
}

function wrapSql(db: PGlite): Sql {
  const queryFn = async <T>(text: string, params: unknown[]) => {
    const res = await db.query<T>(text, params);
    return res.rows;
  };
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
  sql: Sql;
  seedUser: (
    userId: string,
    billing?: {
      customerId?: string | null;
      subscriptionId?: string | null;
      status?: string | null;
      operationKind?: string | null;
    },
  ) => Promise<void>;
}> {
  const db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(await readFile(new URL(file, dir), "utf8"));
  }
  const sql = wrapSql(db);
  const seedUser = async (
    userId: string,
    billing?: {
      customerId?: string | null;
      subscriptionId?: string | null;
      status?: string | null;
      operationKind?: string | null;
    },
  ) => {
    await db.query(
      `insert into "user" ("id","name","email","emailVerified") values ($1,'Test',$1 || '@example.test',true)`,
      [userId],
    );
    await db.query(
      `insert into user_settings(
        user_id, billing_customer_id, billing_subscription_id, billing_status,
        billing_operation_kind, billing_operation_id, billing_operation_started_at
      ) values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        userId,
        billing?.customerId ?? null,
        billing?.subscriptionId ?? null,
        billing?.status ?? null,
        billing?.operationKind ?? null,
        billing?.operationKind ? "op_" + userId : null,
        billing?.operationKind ? new Date(NOW_MS).toISOString() : null,
      ],
    );
  };
  return { db, sql, seedUser };
}

function neverFetch(): typeof fetch {
  return (async () => {
    throw new Error("fetch must not be called");
  }) as typeof fetch;
}

describe("Polar checkout & portal — fail-closed config gates", () => {
  it("fails closed for self-hosted, legacy Paddle, billing disabled, and unapproved production", () => {
    assert.equal(resolvePolarSalesConfig({}).ok, false);
    assert.equal(
      resolvePolarSalesConfig(polarSalesEnv({ APERTURE_DEPLOYMENT_MODE: "self-hosted" })).ok,
      false,
    );
    assert.equal(
      resolvePolarSalesConfig(polarSalesEnv({ APERTURE_BILLING_ENABLED: "0" })).ok,
      false,
    );
    assert.equal(
      resolvePolarSalesConfig(
        polarSalesEnv({
          APERTURE_BILLING_PROVIDER: "paddle",
          PADDLE_API_KEY: "pdl_test_key",
        }),
      ).ok,
      false,
    );
    assert.equal(
      resolvePolarSalesConfig(polarSalesEnv({ POLAR_ENVIRONMENT: "production" })).ok,
      false,
    );
    for (const forSale of [true, false]) {
      assert.equal(
        resolvePolarSalesConfig(
          polarSalesEnv({
            POLAR_ENVIRONMENT: "production",
            APERTURE_POLAR_LIVE_APPROVED: "1",
          }),
          forSale,
        ).ok,
        forSale,
      );
    }
    const authOff = resolvePolarSalesConfig(polarSalesEnv({ VITE_AUTH_ENABLED: "false" }));
    assert.deepEqual(authOff.ok ? null : authOff.code, "auth_required");
  });

  it("never calls fetch or database when sales are disabled", async () => {
    for (const closed of [
      { APERTURE_BILLING_ENABLED: "0" },
      { POLAR_ENVIRONMENT: "production" },
      { APERTURE_DEPLOYMENT_MODE: "self-hosted" },
    ]) {
      const checkout = await createPolarCheckoutSession(
        { userId: "user_1", plan: "pro" },
        { env: polarSalesEnv(closed), fetch: neverFetch() },
      );
      assert.equal(checkout.ok, false);
      if (!checkout.ok) assert.equal(checkout.code, "billing_unavailable");
    }
    for (const without of [
      { APERTURE_DEPLOYMENT_MODE: "self-hosted" },
      { APERTURE_BILLING_PROVIDER: "paddle" },
      { POLAR_ACCESS_TOKEN: "" },
    ]) {
      const portal = await createPolarPortalSession(
        { userId: "user_1" },
        { env: polarSalesEnv(without), fetch: neverFetch() },
      );
      assert.equal(portal.ok, false);
      if (!portal.ok) assert.equal(portal.code, "billing_unavailable");
    }
  });
});

describe("authenticated checkout entry — no provider work without current permission", () => {
  const input = { userId: "user_1", expectedUserId: "user_1", plan: "pro" } as const;

  function refusingPorts() {
    return {
      rateLimit: async () => assert.fail("rate limiter must not be called"),
      refresh: async () => assert.fail("provider refresh must not be called"),
    };
  }

  it("rejects closed, self-hosted, incomplete, unauthenticated and mismatched accounts before any work", async () => {
    for (const extra of [
      { APERTURE_BILLING_ENABLED: "0" },
      { APERTURE_DEPLOYMENT_MODE: "self-hosted" },
      { APERTURE_BILLING_PROVIDER: "none" },
      { POLAR_ENVIRONMENT: "production" },
      { POLAR_ACCESS_TOKEN: "" },
      { VITE_AUTH_ENABLED: "false" },
    ]) {
      const result = await initiatePolarCheckout(input, refusingPorts(), {
        env: polarSalesEnv(extra),
        fetch: neverFetch(),
      });
      assert.equal(result.ok, false);
    }
    for (const owner of [
      { userId: "user_2" },
      { expectedUserId: "" },
      { expectedUserId: ANONYMOUS_POOL_ID },
      { userId: "visitor:abc", expectedUserId: "visitor:abc" },
    ]) {
      const result = await initiatePolarCheckout({ ...input, ...owner }, refusingPorts(), {
        env: polarSalesEnv(),
        fetch: neverFetch(),
      });
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.code, "auth_required");
    }
    const invalidReturn = await initiatePolarCheckout(
      {
        ...input,
        returnUrl: "https://untrusted.example",
      },
      refusingPorts(),
      { env: polarSalesEnv(), fetch: neverFetch() },
    );
    assert.ok(!invalidReturn.ok && invalidReturn.code === "invalid_return_url");
  });

  it("rechecks the same configuration before refresh and before starting checkout", async () => {
    for (const stage of ["rateLimit", "refresh"] as const) {
      for (const change of [
        { APERTURE_BILLING_ENABLED: "0" },
        { POLAR_PRODUCT_PRO: "different_product" },
        { POLAR_ENVIRONMENT: "production", APERTURE_POLAR_LIVE_APPROVED: "1" },
      ]) {
        const env = polarSalesEnv();
        let reads = 0;
        let posts = 0;
        const result = await initiatePolarCheckout(
          input,
          {
            rateLimit: async () => {
              if (stage === "rateLimit") Object.assign(env, change);
              return null;
            },
            refresh: async () => {
              reads++;
              if (stage === "refresh") Object.assign(env, change);
            },
          },
          {
            env,
            sql: (async () => assert.fail("account SQL must not be reached")) as unknown as Sql,
            fetch: (async () => {
              posts++;
              throw new Error("mock only");
            }) as typeof fetch,
          },
        );
        assert.ok(!result.ok && result.code === "billing_unavailable");
        assert.equal(reads, stage === "rateLimit" ? 0 : 1);
        assert.equal(posts, 0);
      }
    }
  });

  it("refuses at the rate limit without touching the provider or account", async () => {
    const result = await initiatePolarCheckout(
      input,
      {
        rateLimit: async () => "Try later",
        refresh: async () => assert.fail("provider refresh must not be called"),
      },
      { env: polarSalesEnv(), fetch: neverFetch() },
    );
    assert.deepEqual(result, { ok: false, code: "rate_limited", error: "Try later" });
  });

  function accountSql(onAccount: () => void = () => undefined): Sql {
    return (async (strings: TemplateStringsArray) => {
      const sql = strings.join("");
      if (sql.includes("aperture_account_deleted")) return [{ deleted: false }];
      assert.ok(sql.includes("from user_settings"));
      onAccount();
      return [
        {
          user_id: "user_1",
          billing_customer_id: null,
          billing_subscription_id: null,
          billing_status: null,
          billing_operation_kind: null,
        },
      ];
    }) as unknown as Sql;
  }

  const checkoutBody = {
    id: "checkout_1",
    url: "https://sandbox.polar.sh/checkout/fixture",
    status: "open",
    expires_at: FUTURE_ISO,
    external_customer_id: "user_1",
    product_id: "prod_pro",
  };

  it("checks again at provider POST and before returning its URL, even across an enabled-config swap", async () => {
    for (const stage of ["account", "post"] as const) {
      for (const change of [
        { APERTURE_BILLING_ENABLED: "0" },
        { POLAR_PRODUCT_PRO: "different_product" },
        { POLAR_ENVIRONMENT: "production", APERTURE_POLAR_LIVE_APPROVED: "1" },
      ]) {
        const env = polarSalesEnv();
        let posts = 0;
        const result = await createPolarCheckoutSession(input, {
          env,
          sql: accountSql(() => {
            if (stage === "account") Object.assign(env, change);
          }),
          now: () => NOW_MS,
          fetch: (async () => {
            posts++;
            if (stage === "post") Object.assign(env, change);
            return Response.json(checkoutBody);
          }) as typeof fetch,
        });
        assert.ok(!result.ok && result.code === "billing_unavailable");
        assert.equal(posts, stage === "account" ? 0 : 1);
        assert.equal("url" in result, false);
      }
    }
  });

  it("starts enabled checkout through the authenticated entry point with a mock-only provider", async () => {
    const calls: string[] = [];
    const result = await initiatePolarCheckout(
      input,
      {
        rateLimit: async (id) => {
          calls.push("limit:" + id);
          return null;
        },
        refresh: async (id) => {
          calls.push("refresh:" + id);
        },
      },
      {
        env: polarSalesEnv(),
        sql: accountSql(),
        now: () => NOW_MS,
        fetch: (async (url, init) => {
          calls.push("post");
          assert.equal(url, "https://sandbox-api.polar.sh/v1/checkouts/");
          assert.equal(init?.method, "POST");
          const payload = JSON.parse(init?.body as string);
          assert.deepEqual(payload.products, ["prod_pro"]);
          assert.equal(payload.external_customer_id, input.userId);
          assert.equal(payload.metadata.aperture_user_id, input.userId);
          return Response.json(checkoutBody);
        }) as typeof fetch,
      },
    );
    assert.ok(result.ok);
    assert.equal(result.url, checkoutBody.url);
    assert.deepEqual(calls, ["limit:user_1", "refresh:user_1", "post"]);
  });
});

describe("Polar return/success URL validation", () => {
  it("accepts same-origin HTTPS URLs and safe relative paths", () => {
    const env = polarSalesEnv();
    assert.deepEqual(validatePolarReturnUrl(undefined, env), { ok: true, url: undefined });
    assert.deepEqual(validatePolarReturnUrl("https://aperture.test/settings?tab=plan", env), {
      ok: true,
      url: "https://aperture.test/settings?tab=plan",
    });
    assert.deepEqual(validatePolarReturnUrl("/settings?tab=plan", env), {
      ok: true,
      url: "https://aperture.test/settings?tab=plan",
    });
  });

  it("rejects non-HTTPS, cross-origin, credentialed, and protocol-relative URLs", () => {
    const env = polarSalesEnv();
    for (const bad of [
      "http://aperture.test/settings",
      "javascript:alert(1)",
      "https://evil.test/settings",
      "//evil.test/settings",
      "https://user:pass@aperture.test/settings",
      "/\\evil.test",
    ]) {
      const result = validatePolarReturnUrl(bad, env);
      assert.equal(result.ok, false, `expected ${bad} to be rejected`);
      if (!result.ok) assert.equal(result.code, "invalid_return_url");
    }

    const noOrigin = validatePolarReturnUrl(
      "https://aperture.test/settings",
      polarSalesEnv({ BETTER_AUTH_URL: undefined, APERTURE_SITE_URL: undefined }),
    );
    assert.equal(noOrigin.ok, false);
  });
});

describe("createPolarCheckoutSession — PGLite integration with stubbed fetch", () => {
  it("rejects anonymous, visitor, deleted, deleting, and missing accounts", async () => {
    const { db, sql, seedUser } = await openMigratedDb();
    try {
      for (const badUser of ["", "   ", ANONYMOUS_POOL_ID, "visitor:abc123", "user with spaces"]) {
        const res = await createPolarCheckoutSession(
          { userId: badUser, plan: "pro" },
          { env: polarSalesEnv(), sql, fetch: neverFetch(), now: () => NOW_MS },
        );
        assert.equal(res.ok, false);
        if (!res.ok) assert.equal(res.code, "auth_required");
      }

      const missing = await createPolarCheckoutSession(
        { userId: "user_missing", plan: "pro" },
        { env: polarSalesEnv(), sql, fetch: neverFetch(), now: () => NOW_MS },
      );
      assert.equal(missing.ok, false);
      if (!missing.ok) assert.equal(missing.code, "account_not_found");

      await seedUser("user_deleting", { operationKind: "delete" });
      const deleting = await createPolarCheckoutSession(
        { userId: "user_deleting", plan: "pro" },
        { env: polarSalesEnv(), sql, fetch: neverFetch(), now: () => NOW_MS },
      );
      assert.equal(deleting.ok, false);
      if (!deleting.ok) assert.equal(deleting.code, "account_deleted");

      await seedUser("user_purged");
      await db.query("select * from aperture_purge_account($1)", ["user_purged"]);
      const purged = await createPolarCheckoutSession(
        { userId: "user_purged", plan: "pro" },
        { env: polarSalesEnv(), sql, fetch: neverFetch(), now: () => NOW_MS },
      );
      assert.equal(purged.ok, false);
      if (!purged.ok) assert.equal(purged.code, "account_deleted");
    } finally {
      await db.close();
    }
  });

  it("blocks duplicate live checkouts and points active subscribers to the portal", async () => {
    const { db, sql, seedUser } = await openMigratedDb();
    try {
      await seedUser("user_active", {
        customerId: "cus_active",
        subscriptionId: "sub_active",
        status: "active",
      });
      const activeRes = await createPolarCheckoutSession(
        { userId: "user_active", plan: "team" },
        { env: polarSalesEnv(), sql, fetch: neverFetch(), now: () => NOW_MS },
      );
      assert.equal(activeRes.ok, false);
      if (!activeRes.ok) {
        assert.equal(activeRes.code, "already_subscribed");
        assert.match(activeRes.error, /portal/i);
      }

      await seedUser("user_past_due", {
        customerId: "cus_pd",
        subscriptionId: "sub_pd",
        status: "past_due",
      });
      const pastDueRes = await createPolarCheckoutSession(
        { userId: "user_past_due", plan: "pro" },
        { env: polarSalesEnv(), sql, fetch: neverFetch(), now: () => NOW_MS },
      );
      assert.equal(pastDueRes.ok, false);
      if (!pastDueRes.ok) assert.equal(pastDueRes.code, "already_subscribed");
    } finally {
      await db.close();
    }
  });

  it("checks two monthly Team seats at $58 with inclusive or exclusive tax", async () => {
    const { db, sql, seedUser } = await openMigratedDb();
    try {
      await seedUser("user_1");
      const quote = {
        id: "chk_team",
        status: "open",
        expires_at: FUTURE_ISO,
        url: "https://sandbox.polar.sh/checkout/polar_c_123",
        external_customer_id: "user_1",
        product_id: "prod_team",
        products: [{ id: "prod_team" }],
        product: {
          id: "prod_team",
          is_recurring: true,
          recurring_interval: "month",
          recurring_interval_count: 1,
        },
        seats: 2,
        min_seats: 2,
        amount: 5800,
        net_amount: 5800,
        currency: "usd",
        allow_trial: false,
        allow_discount_codes: false,
        discount_amount: 0,
      };
      async function create(response: unknown) {
        let sent: unknown;
        const result = await createPolarCheckoutSession(
          { userId: "user_1", plan: "team" },
          {
            sql,
            env: polarSalesEnv(),
            now: () => NOW_MS,
            fetch: async (_url, init) => {
              sent = JSON.parse(String(init?.body));
              return Response.json(response);
            },
          },
        );
        assert.equal((sent as { seats: number }).seats, 2);
        assert.equal((sent as { min_seats: number }).min_seats, 2);
        return result;
      }
      assert.equal((await create(quote)).ok, true);
      const inclusive = {
        ...quote,
        tax_behavior: "inclusive",
        tax_amount: 1160,
        net_amount: 4640,
        total_amount: 5800,
      };
      assert.equal((await create(inclusive)).ok, true);
      assert.equal(
        (
          await create({
            ...quote,
            tax_behavior: "exclusive",
            tax_amount: 1450,
            total_amount: 7250,
          })
        ).ok,
        true,
      );
      for (const patch of [
        { total_amount: 5799 },
        { tax_amount: 1159 },
        { net_amount: 4641 },
        { tax_behavior: "exclusive" },
        { tax_behavior: null },
        { tax_amount: null },
        { tax_amount: -1, net_amount: 5801 },
        { tax_amount: 1160.5, net_amount: 4639.5 },
        { total_amount: undefined },
        { amount: 2900 },
        { seats: 1 },
        { discount_amount: 1 },
      ]) {
        assert.equal((await create({ ...inclusive, ...patch })).ok, false);
      }
      for (const patch of [
        { seats: 1, amount: 2900, net_amount: 2900 },
        { seats: 1 },
        { seats: undefined },
        { min_seats: 1 },
        { amount: 2900, net_amount: 2900 },
        { net_amount: 5799 },
        { currency: "eur" },
        { product: { ...quote.product, recurring_interval: "year" } },
        { products: [{ id: "prod_team" }, { id: "prod_pro" }] },
      ]) {
        const result = await create({ ...quote, ...patch });
        assert.equal(result.ok, false);
        assert.ok(!("url" in result));
      }
    } finally {
      await db.close();
    }
  });

  it("creates a verified sandbox checkout bound to the signed-in userId", async () => {
    const { db, sql, seedUser } = await openMigratedDb();
    try {
      await seedUser("user_1", {
        customerId: "cus_old",
        subscriptionId: "sub_old",
        status: "canceled",
      });

      const calls: Array<{ url: string; init?: RequestInit }> = [];
      const stubFetch = (async (input: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(input), init });
        return Response.json({
          id: "chk_123",
          url: "https://sandbox.polar.sh/checkout/polar_c_123",
          status: "open",
          expires_at: FUTURE_ISO,
          external_customer_id: "user_1",
          product_id: "prod_pro",
          products: [{ id: "prod_pro" }],
        });
      }) as typeof fetch;

      const res = await createPolarCheckoutSession(
        {
          userId: "user_1",
          plan: "pro",
          successUrl: "/settings?tab=plan&checkout=ok",
          returnUrl: "https://aperture.test/pricing",
        },
        {
          env: polarSalesEnv({ POLAR_DISCOUNT_PRO: "disc_pro" }),
          sql,
          fetch: stubFetch,
          now: () => NOW_MS,
        },
      );

      assert.deepEqual(res, {
        ok: true,
        environment: "sandbox",
        checkoutId: "chk_123",
        url: "https://sandbox.polar.sh/checkout/polar_c_123",
        expiresAt: FUTURE_ISO,
        plan: "pro",
      });

      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.url, "https://sandbox-api.polar.sh/v1/checkouts/");
      assert.equal(calls[0]!.init?.method, "POST");
      assert.equal(calls[0]!.init?.redirect, "error");
      const sentBody = JSON.parse(String(calls[0]!.init?.body));
      assert.deepEqual(sentBody, {
        products: ["prod_pro"],
        external_customer_id: "user_1",
        metadata: { aperture_user_id: "user_1", aperture_plan: "pro" },
        allow_discount_codes: false,
        allow_trial: false,
        discount_id: "disc_pro",
        success_url: "https://aperture.test/settings?tab=plan&checkout=ok",
        return_url: "https://aperture.test/pricing",
      });
    } finally {
      await db.close();
    }
  });

  it("brings the buyer back to this site, wherever the checkout was started", async () => {
    const { db, sql, seedUser } = await openMigratedDb();
    try {
      await seedUser("user_1");
      const sent = async (site: string | undefined) => {
        let body: Record<string, unknown> = {};
        await createPolarCheckoutSession(
          { userId: "user_1", plan: "pro" },
          {
            env: polarSalesEnv({ BETTER_AUTH_URL: site }),
            sql,
            fetch: async (_url, init) => {
              body = JSON.parse(String(init?.body));
              return new Response(null, { status: 500 });
            },
          },
        );
        return [body.success_url, body.return_url];
      };
      assert.deepEqual(await sent("https://aperture.test/"), [
        "https://aperture.test/settings?tab=plan&checkout=done",
        "https://aperture.test/pricing",
      ]);
      // Without a public address of its own the checkout still opens.
      assert.deepEqual(await sent("http://localhost:8080"), [undefined, undefined]);
      assert.deepEqual(await sent(undefined), [undefined, undefined]);
    } finally {
      await db.close();
    }
  });

  it("rejects spoofed Polar checkout hosts, mismatched owners, expired sessions, and redacts upstream errors", async () => {
    const { db, sql, seedUser } = await openMigratedDb();
    try {
      await seedUser("user_1");

      // Wrong Polar origin (prod host in sandbox)
      const wrongOrigin = await createPolarCheckoutSession(
        { userId: "user_1", plan: "pro" },
        {
          env: polarSalesEnv(),
          sql,
          now: () => NOW_MS,
          fetch: (async () =>
            Response.json({
              id: "chk_bad",
              url: "https://polar.sh/checkout/wrong_env",
              status: "open",
              expires_at: FUTURE_ISO,
              external_customer_id: "user_1",
              product_id: "prod_pro",
            })) as typeof fetch,
        },
      );
      assert.equal(wrongOrigin.ok, false);
      if (!wrongOrigin.ok) assert.equal(wrongOrigin.code, "provider_error");

      // Mismatched external_customer_id
      const wrongOwner = await createPolarCheckoutSession(
        { userId: "user_1", plan: "pro" },
        {
          env: polarSalesEnv(),
          sql,
          now: () => NOW_MS,
          fetch: (async () =>
            Response.json({
              id: "chk_other",
              url: "https://sandbox.polar.sh/checkout/other",
              status: "open",
              expires_at: FUTURE_ISO,
              external_customer_id: "user_2",
              product_id: "prod_pro",
            })) as typeof fetch,
        },
      );
      assert.equal(wrongOwner.ok, false);

      // Expired checkout
      const expired = await createPolarCheckoutSession(
        { userId: "user_1", plan: "pro" },
        {
          env: polarSalesEnv(),
          sql,
          now: () => NOW_MS,
          fetch: (async () =>
            Response.json({
              id: "chk_exp",
              url: "https://sandbox.polar.sh/checkout/exp",
              status: "open",
              expires_at: PAST_ISO,
              external_customer_id: "user_1",
              product_id: "prod_pro",
            })) as typeof fetch,
        },
      );
      assert.equal(expired.ok, false);

      // Upstream 401 containing token and internal body — must never leak
      const upstreamFail = await createPolarCheckoutSession(
        { userId: "user_1", plan: "pro" },
        {
          env: polarSalesEnv(),
          sql,
          now: () => NOW_MS,
          fetch: (async () =>
            new Response(`Unauthorized for Bearer ${TOKEN} internal_stack_trace`, {
              status: 401,
            })) as typeof fetch,
        },
      );
      assert.equal(upstreamFail.ok, false);
      if (!upstreamFail.ok) {
        assert.equal(upstreamFail.code, "provider_error");
        assert.equal(upstreamFail.error.includes(TOKEN), false);
        assert.equal(upstreamFail.error.includes("internal_stack_trace"), false);
      }

      // Network throw containing token — must never leak
      const thrownFail = await createPolarCheckoutSession(
        { userId: "user_1", plan: "pro" },
        {
          env: polarSalesEnv(),
          sql,
          now: () => NOW_MS,
          fetch: (async () => {
            throw new Error(`ECONNRESET with ${TOKEN}`);
          }) as typeof fetch,
        },
      );
      assert.equal(thrownFail.ok, false);
      if (!thrownFail.ok) {
        assert.equal(thrownFail.code, "provider_error");
        assert.equal(thrownFail.error.includes(TOKEN), false);
      }
    } finally {
      await db.close();
    }
  });
});

describe("createPolarPortalSession — PGLite integration with stubbed fetch", () => {
  it("opens portal only for the signed-in user's own verified Polar customer", async () => {
    const { db, sql, seedUser } = await openMigratedDb();
    try {
      await seedUser("user_no_cus");
      const noCustomer = await createPolarPortalSession(
        { userId: "user_no_cus" },
        { env: polarSalesEnv(), sql, fetch: neverFetch() },
      );
      assert.equal(noCustomer.ok, false);
      if (!noCustomer.ok) assert.equal(noCustomer.code, "no_customer");

      await seedUser("user_1", { customerId: "cus_1", subscriptionId: "sub_1", status: "active" });

      // Cross-owner mismatch in Polar response must be rejected. When Polar keeps the payment
      // under another customer, the person hears where to cancel instead.
      const portal = "https://sandbox.polar.sh/aperture/portal?customer_session_token=tok";
      for (const [answer, code] of [
        [{ customer: { id: "cus_other", external_id: "user_1" } }, "other_customer"],
        [{ customer: { id: "cus_1", external_id: "user_2" } }, "provider_error"],
        [422, "other_customer"],
        [404, "other_customer"],
        [500, "provider_error"],
      ] as const) {
        const refused = await createPolarPortalSession(
          { userId: "user_1" },
          {
            env: polarSalesEnv(),
            sql,
            fetch: async () =>
              typeof answer === "number"
                ? new Response(`${TOKEN} ${portal}`, { status: answer })
                : Response.json({ ...answer, customer_portal_url: portal }),
          },
        );
        assert.equal(refused.ok, false);
        if (refused.ok) continue;
        assert.equal(refused.code, code);
        assert.equal(/receipt/.test(refused.error), code === "other_customer");
        assert.doesNotMatch(JSON.stringify(refused), /https:|polar_oat/);
      }

      // Wrong portal origin must be rejected
      const spoofedHost = await createPolarPortalSession(
        { userId: "user_1" },
        {
          env: polarSalesEnv(),
          sql,
          fetch: (async () =>
            Response.json({
              customer: { id: "cus_1", external_id: "user_1" },
              customer_portal_url: "https://evil.test/portal",
            })) as typeof fetch,
        },
      );
      assert.equal(spoofedHost.ok, false);

      // Happy path in sandbox
      const calls: Array<{ url: string; init?: RequestInit }> = [];
      const happy = await createPolarPortalSession(
        { userId: "user_1" },
        {
          env: polarSalesEnv(),
          sql,
          fetch: (async (input: string | URL | Request, init?: RequestInit) => {
            calls.push({ url: String(input), init });
            return Response.json({
              customer: { id: "cus_1", external_id: "user_1" },
              customer_portal_url:
                "https://sandbox.polar.sh/aperture/portal?customer_session_token=tok_ok",
            });
          }) as typeof fetch,
        },
      );
      assert.deepEqual(happy, {
        ok: true,
        environment: "sandbox",
        url: "https://sandbox.polar.sh/aperture/portal?customer_session_token=tok_ok",
      });
      assert.equal(calls.length, 1);
      assert.equal(calls[0]!.url, "https://sandbox-api.polar.sh/v1/customer-sessions/");
      assert.deepEqual(JSON.parse(String(calls[0]!.init?.body)), {
        external_customer_id: "user_1",
      });

      // Sales are off, and someone who pays already can still cancel.
      const stillOpen = await createPolarPortalSession(
        { userId: "user_1" },
        {
          env: polarSalesEnv({ APERTURE_BILLING_ENABLED: "" }),
          sql,
          fetch: async () =>
            Response.json({
              customer: { id: "cus_1", external_id: "user_1" },
              customer_portal_url: portal,
            }),
        },
      );
      assert.equal(stillOpen.ok, true);

      // Production host enforcement
      const prodCalls: string[] = [];
      const prodHappy = await createPolarPortalSession(
        { userId: "user_1" },
        {
          env: polarSalesEnv({ POLAR_ENVIRONMENT: "production" }),
          sql,
          fetch: (async (input: string | URL | Request) => {
            prodCalls.push(String(input));
            return Response.json({
              customer: { id: "cus_1", external_id: "user_1" },
              customer_portal_url:
                "https://polar.sh/aperture/portal?customer_session_token=tok_live",
            });
          }) as typeof fetch,
        },
      );
      assert.equal(prodHappy.ok, true);
      assert.deepEqual(prodCalls, ["https://api.polar.sh/v1/customer-sessions/"]);
    } finally {
      await db.close();
    }
  });
});
