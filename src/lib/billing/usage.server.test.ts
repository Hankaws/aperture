import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql, TransactionRunner } from "@/lib/db";
import { loadBillingUsage } from "./usage.server.ts";
import { ownerLaunchReadiness } from "./launch-readiness.ts";
import { addTeamOrgMember, createTeamOrg } from "./team-org.server.ts";

function wrapSql(db: PGlite): Sql {
  const queryFn = async <T>(text: string, params: unknown[]) =>
    (await db.query<T>(text, params)).rows;
  const sql = (async <T = Record<string, unknown>>(
    strings: TemplateStringsArray,
    ...values: unknown[]
  ): Promise<T[]> => {
    let text = strings[0];
    for (let i = 0; i < values.length; i += 1) text += "$" + (i + 1) + strings[i + 1];
    return queryFn<T>(text, values);
  }) as unknown as Sql;
  sql.query = <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    queryFn<T>(text, params);
  return sql;
}

let db: PGlite;
let sql: Sql;

const month = () => {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};

before(async () => {
  db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(await readFile(new URL(file, dir), "utf8"));
  }
  sql = wrapSql(db);
});

after(async () => {
  await db.close();
});

async function seed(userId: string, plan: string, extra: Record<string, string | number> = {}) {
  await db.query(
    `insert into "user" ("id","name","email","emailVerified") values ($1, $1, $1 || '@example.test', true)`,
    [userId],
  );
  await db.query("insert into user_settings(user_id, plan) values ($1, $2)", [userId, plan]);
  for (const [column, value] of Object.entries(extra)) {
    await db.query(`update user_settings set ${column} = $2 where user_id = $1`, [userId, value]);
  }
}

const SALES = {
  APERTURE_DEPLOYMENT_MODE: "hosted",
  APERTURE_BILLING_PROVIDER: "polar",
  APERTURE_BILLING_ENABLED: "1",
  POLAR_ENVIRONMENT: "sandbox",
  POLAR_ACCESS_TOKEN: "polar_oat_test_secret_value",
  POLAR_WEBHOOK_SECRET:
    "whsec_" + Buffer.from("0123456789abcdef0123456789abcdef").toString("base64"),
  POLAR_PRODUCT_PRO: "prod_pro",
  POLAR_PRODUCT_TEAM: "prod_team",
  APERTURE_SITE_URL: "https://aperture.example",
};

describe("billing usage view against PGLite", () => {
  it("reports self-hosted usage without commercial entry points", async () => {
    await seed("u_self", "pro", { sandbox_runs_used: 5, sandbox_run_period: month() });
    const result = await loadBillingUsage("u_self", {
      env: { ...SALES, APERTURE_DEPLOYMENT_MODE: "" },
      sql,
    });
    assert.ok(result.ok);
    if (!result.ok) return;
    assert.equal(result.usage.deployment, "self-hosted");
    assert.equal(result.usage.plan, "pro");
    assert.equal(result.usage.sandbox.used, 5);
    assert.equal(result.usage.sandbox.cap, 70);
    assert.equal(result.usage.salesEnabled, false);
    assert.equal(result.usage.upgradeAvailable, false);
    assert.equal(result.usage.portalAvailable, false);
    assert.equal(result.usage.team, null);
  });

  it("reports hosted Hobby, Pro, and Team usage against their caps", async () => {
    const env = { APERTURE_DEPLOYMENT_MODE: "hosted" };
    await seed("u_hobby", "hobby");
    await seed("u_pro", "pro", { sandbox_runs_used: 70, sandbox_run_period: month() });
    await seed("u_team", "team", { sandbox_runs_used: 12, sandbox_run_period: month() });
    await db.query(
      "insert into user_jobs (id, user_id, kind, instruction, status, slot) values ('uj1', 'u_team', 'composer', 'x', 'running', 0), ('uj2', 'u_team', 'composer', 'x', 'queued', 1), ('uj3', 'u_team', 'composer', 'x', 'done', 2)",
    );

    const hobby = await loadBillingUsage("u_hobby", { env, sql });
    assert.ok(hobby.ok);
    if (hobby.ok) {
      assert.equal(hobby.usage.plan, "hobby");
      assert.equal(hobby.usage.sandbox.cap, 0);
      assert.equal(hobby.usage.sandbox.allowed, false);
      assert.equal(hobby.usage.backgroundJobs.cap, 1);
      assert.equal(hobby.usage.hostedPrChecks, false);
    }

    const pro = await loadBillingUsage("u_pro", { env, sql });
    assert.ok(pro.ok);
    if (pro.ok) {
      assert.equal(pro.usage.sandbox.used, 70);
      assert.equal(pro.usage.sandbox.remaining, 0);
      assert.equal(pro.usage.sandbox.allowed, false);
      assert.equal(pro.usage.hostedPrChecks, true);
    }

    const team = await loadBillingUsage("u_team", { env, sql });
    assert.ok(team.ok);
    if (team.ok) {
      assert.equal(team.usage.sandbox.used, 12);
      assert.equal(team.usage.sandbox.cap, 200);
      assert.equal(team.usage.backgroundJobs.used, 2);
      assert.equal(team.usage.backgroundJobs.cap, 3);
      assert.equal(team.usage.orgBilling, true);
    }
  });

  it("ignores sandbox usage from an earlier month", async () => {
    await seed("u_old", "pro", { sandbox_runs_used: 40, sandbox_run_period: "2000-01" });
    const result = await loadBillingUsage("u_old", {
      env: { APERTURE_DEPLOYMENT_MODE: "hosted" },
      sql,
    });
    assert.ok(result.ok && result.usage.sandbox.used === 0);
  });

  it("treats a lapsed subscription as Hobby", async () => {
    await seed("u_lapsed", "team", {
      billing_subscription_id: "sub_l",
      billing_status: "canceled",
    });
    const result = await loadBillingUsage("u_lapsed", {
      env: { APERTURE_DEPLOYMENT_MODE: "hosted" },
      sql,
    });
    assert.ok(result.ok && result.usage.plan === "hobby");
  });

  it("shows the pooled Team org seats to a member", async () => {
    const hosted = { APERTURE_DEPLOYMENT_MODE: "hosted" };
    let n = 0;
    const deps = {
      env: hosted,
      sql,
      transaction: ((fn) =>
        db.transaction(async (tx) => fn(wrapSql(tx as unknown as PGlite)))) as TransactionRunner,
      newId: () => `org_usage_${(n += 1)}`,
    };
    await seed("u_org_owner", "team");
    await seed("u_org_member", "team");
    assert.ok((await createTeamOrg("u_org_owner", { seats: 3 }, deps as never)).ok);
    assert.ok(
      (await addTeamOrgMember("u_org_owner", { member: "u_org_member" }, deps as never)).ok,
    );
    const result = await loadBillingUsage("u_org_member", { env: hosted, sql });
    assert.ok(result.ok);
    if (result.ok) {
      assert.deepEqual(result.usage.team, { seats: 3, assignedSeats: 2, role: "member" });
      assert.equal(result.usage.sandbox.cap, 600);
    }
  });

  it("offers an upgrade only while sales are on, and the portal to whoever has a customer", async () => {
    await seed("u_sales", "hobby", { billing_customer_id: "cus_secret_123" });
    const off = await loadBillingUsage("u_sales", {
      env: { ...SALES, APERTURE_BILLING_ENABLED: "0" },
      sql,
    });
    assert.ok(off.ok && !off.usage.salesEnabled && !off.usage.upgradeAvailable);
    assert.ok(off.usage.portalAvailable, "a subscriber can still cancel");
    for (const without of [
      { APERTURE_DEPLOYMENT_MODE: "self-hosted" },
      { APERTURE_BILLING_PROVIDER: "" },
    ]) {
      const view = await loadBillingUsage("u_sales", { env: { ...SALES, ...without }, sql });
      assert.ok(view.ok && !view.usage.portalAvailable);
    }

    await seed("u_never_paid", "hobby");
    const never = await loadBillingUsage("u_never_paid", { env: SALES, sql });
    assert.ok(never.ok && never.usage.upgradeAvailable && !never.usage.portalAvailable);
    // A second checkout is refused: the portal changes a plan that is paid for.
    await seed("u_paying", "pro", {
      billing_customer_id: "cus_2",
      billing_subscription_id: "sub_2",
      billing_status: "active",
    });
    const paying = await loadBillingUsage("u_paying", { env: SALES, sql });
    assert.ok(paying.ok && !paying.usage.upgradeAvailable && paying.usage.portalAvailable);

    const authOff = await loadBillingUsage("u_sales", {
      env: { ...SALES, VITE_AUTH_ENABLED: "false" },
      sql,
    });
    assert.ok(authOff.ok && !authOff.usage.salesEnabled && !authOff.usage.upgradeAvailable);
    assert.equal(authOff.usage.portalAvailable, false);

    const liveUnapproved = await loadBillingUsage("u_sales", {
      env: { ...SALES, POLAR_ENVIRONMENT: "production" },
      sql,
    });
    assert.ok(liveUnapproved.ok && !liveUnapproved.usage.salesEnabled);

    const on = await loadBillingUsage("u_sales", { env: SALES, sql });
    assert.ok(on.ok);
    if (on.ok) {
      assert.equal(on.usage.salesEnabled, true);
      assert.equal(on.usage.upgradeAvailable, true);
      assert.equal(on.usage.portalAvailable, true);
    }
    const text = JSON.stringify(on);
    for (const secret of [
      "polar_oat_test_secret_value",
      SALES.POLAR_WEBHOOK_SECRET,
      "cus_secret_123",
      "prod_pro",
    ]) {
      assert.ok(!text.includes(secret), `usage view leaks ${secret}`);
    }
  });

  it("never offers commercial entry points to anonymous visitors", async () => {
    const result = await loadBillingUsage("visitor:abc", { env: SALES, sql });
    if (result.ok) {
      assert.equal(result.usage.signedIn, false);
      assert.equal(result.usage.salesEnabled, false);
    }
  });

  it("refuses a deleted account", async () => {
    await seed("u_gone", "pro");
    await db.query("select * from aperture_purge_account($1)", ["u_gone"]);
    const result = await loadBillingUsage("u_gone", {
      env: { APERTURE_DEPLOYMENT_MODE: "hosted" },
      sql,
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "account_unavailable");
  });

  it("fails closed without leaking lookup errors", async () => {
    const broken = (async () => {
      throw new Error("db-internal-host password=hunter2");
    }) as unknown as Sql;
    broken.query = async () => {
      throw new Error("db-internal-host password=hunter2");
    };
    const result = await loadBillingUsage("u_any", {
      env: { APERTURE_DEPLOYMENT_MODE: "hosted" },
      sql: broken,
    });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "usage_unavailable");
    assert.doesNotMatch(JSON.stringify(result), /db-internal-host|hunter2/);

    const result2 = await loadBillingUsage("u_hobby", {
      env: { APERTURE_DEPLOYMENT_MODE: "hosted" },
      sql,
      loadSnapshot: async () => {
        throw new Error("snapshot exploded");
      },
    });
    assert.equal(result2.ok, false);
  });
});

describe("owner launch readiness", () => {
  it("reports missing settings without revealing secret values", () => {
    const report = ownerLaunchReadiness({});
    assert.equal(report.technicallyReady, false);
    assert.equal(report.salesEnabled, false);
    assert.equal(report.polarEnvironment, null);
    assert.ok(report.ownerDecisions.length >= 5);
  });

  it("is technically ready for sandbox sales when every gate is set, and hides secrets", () => {
    const report = ownerLaunchReadiness(SALES, true);
    assert.equal(report.salesEnabled, true);
    assert.equal(report.polarEnvironment, "sandbox");
    assert.equal(report.technicallyReady, true, JSON.stringify(report.items));
    const text = JSON.stringify(report);
    assert.ok(!text.includes(SALES.POLAR_ACCESS_TOKEN));
    assert.ok(!text.includes(SALES.POLAR_WEBHOOK_SECRET));
  });

  it("does not report readiness when sign-in is disabled", () => {
    const report = ownerLaunchReadiness({ ...SALES, VITE_AUTH_ENABLED: "false" }, true);
    assert.equal(report.technicallyReady, false);
    assert.equal(report.salesEnabled, false);
    assert.equal(report.items.find((i) => i.id === "sign_in")?.ok, false);
  });

  it("is not ready for Polar production until live sales are approved", () => {
    const report = ownerLaunchReadiness({ ...SALES, POLAR_ENVIRONMENT: "production" }, true);
    assert.equal(report.salesEnabled, false);
    assert.equal(report.items.find((i) => i.id === "live_approved")?.ok, false);
    const approved = {
      ...SALES,
      POLAR_ENVIRONMENT: "production",
      APERTURE_POLAR_LIVE_APPROVED: "1",
    };
    assert.equal(ownerLaunchReadiness(approved, true).salesEnabled, true);
    const paused = ownerLaunchReadiness(approved, false);
    assert.equal(paused.salesEnabled, false);
    assert.equal(paused.items.find((i) => i.id === "public_pricing")?.ok, false);
  });
});
