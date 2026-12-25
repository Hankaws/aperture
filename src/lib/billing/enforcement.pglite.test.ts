import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { after, before, describe, it } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "@/lib/db";
import { runScript } from "../sandbox/run.server.ts";
import type { RunRequest, SandboxRunner } from "../sandbox/runner.ts";
import {
  authorizeBackgroundJobStart,
  authorizeHostedPrCheck,
  authorizeSandboxRun,
} from "./enforcement.server.ts";

const HOSTED = { APERTURE_DEPLOYMENT_MODE: "hosted" };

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

async function seed(userId: string, plan: string, extra: Record<string, string | number> = {}) {
  await db.query(
    `insert into "user" ("id","name","email","emailVerified") values ($1,'Test',$1 || '@example.test',true)`,
    [userId],
  );
  await db.query("insert into user_settings(user_id, plan) values ($1, $2)", [userId, plan]);
  for (const [column, value] of Object.entries(extra)) {
    await db.query(`update user_settings set ${column} = $2 where user_id = $1`, [userId, value]);
  }
}

async function addJob(userId: string, id: string, status: string, slot: number) {
  await db.query(
    "insert into user_jobs (id, user_id, kind, instruction, status, slot) values ($1, $2, 'composer', 'x', $3, $4)",
    [id, userId, status, slot],
  );
}

class CountingRunner implements SandboxRunner {
  readonly name = "counting";
  runs = 0;
  async run(_request: RunRequest) {
    this.runs += 1;
    return { ok: true as const, passed: true, steps: [] };
  }
}

const FILES = { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) };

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

describe("hosted enforcement against PGLite", () => {
  it("reads real plans: Hobby refused hosted PR checks, Pro and Team allowed", async () => {
    await seed("pgl_hobby", "hobby");
    await seed("pgl_pro", "pro");
    await seed("pgl_team", "team");
    const hobby = await authorizeHostedPrCheck("pgl_hobby", { env: HOSTED, database: sql });
    assert.equal(hobby.ok, false);
    if (!hobby.ok) assert.equal(hobby.code, "entitlement_required");
    assert.deepEqual(await authorizeHostedPrCheck("pgl_pro", { env: HOSTED, database: sql }), {
      ok: true,
      enforced: true,
    });
    assert.deepEqual(await authorizeHostedPrCheck("pgl_team", { env: HOSTED, database: sql }), {
      ok: true,
      enforced: true,
    });
  });

  it("treats a lapsed paid subscription as Hobby", async () => {
    await seed("pgl_lapsed", "pro");
    await db.query(
      "update user_settings set billing_subscription_id = 'sub_lapsed', billing_status = 'canceled' where user_id = 'pgl_lapsed'",
    );
    const result = await authorizeHostedPrCheck("pgl_lapsed", { env: HOSTED, database: sql });
    assert.equal(result.ok, false);
  });

  it("counts live background jobs for the concurrency cap", async () => {
    await seed("pgl_jobs_hobby", "hobby");
    await seed("pgl_jobs_team", "team");
    assert.deepEqual(
      await authorizeBackgroundJobStart("pgl_jobs_hobby", { env: HOSTED, database: sql }),
      { ok: true, enforced: true },
    );
    await addJob("pgl_jobs_hobby", "job_h1", "running", 0);
    const hobby = await authorizeBackgroundJobStart("pgl_jobs_hobby", {
      env: HOSTED,
      database: sql,
    });
    assert.equal(hobby.ok, false);
    if (!hobby.ok) assert.equal(hobby.code, "concurrency_limit_reached");

    await addJob("pgl_jobs_team", "job_t1", "running", 0);
    await addJob("pgl_jobs_team", "job_t2", "queued", 1);
    assert.deepEqual(
      await authorizeBackgroundJobStart("pgl_jobs_team", { env: HOSTED, database: sql }),
      { ok: true, enforced: true },
    );
    await addJob("pgl_jobs_team", "job_t3", "running", 2);
    const team = await authorizeBackgroundJobStart("pgl_jobs_team", { env: HOSTED, database: sql });
    assert.equal(team.ok, false);
    if (!team.ok) assert.equal(team.code, "concurrency_limit_reached");
  });

  it("refuses an account whose deletion is in progress", async () => {
    await seed("pgl_deleting", "team");
    await db.query(
      "update user_settings set billing_operation_kind = 'delete', billing_operation_id = 'op_del', billing_operation_started_at = now() where user_id = 'pgl_deleting'",
    );
    const result = await authorizeSandboxRun("pgl_deleting", { env: HOSTED, database: sql });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "account_unavailable");
  });

  it("fails closed when the database cannot answer", async () => {
    const broken = {
      query: async () => {
        throw new Error("boom secret_internal");
      },
    } as unknown as Sql;
    const failing = (async () => {
      throw new Error("boom secret_internal");
    }) as unknown as Sql;
    failing.query = broken.query;
    const result = await authorizeSandboxRun("pgl_pro", { env: HOSTED, database: failing });
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "entitlement_unavailable");
    assert.doesNotMatch(JSON.stringify(result), /secret_internal/);
  });

  it("leaves self-hosted mode untouched even when the database cannot answer", async () => {
    const failing = (async () => {
      throw new Error("down");
    }) as unknown as Sql;
    failing.query = async () => {
      throw new Error("down");
    };
    assert.deepEqual(await authorizeSandboxRun("pgl_hobby", { env: {}, database: failing }), {
      ok: true,
      enforced: false,
    });
  });
});

describe("server sandbox runs at the run boundary", () => {
  const saved = process.env.APERTURE_DEPLOYMENT_MODE;
  after(() => {
    if (saved === undefined) delete process.env.APERTURE_DEPLOYMENT_MODE;
    else process.env.APERTURE_DEPLOYMENT_MODE = saved;
  });

  it("self-hosted: a Pro run behaves as before and hosted Hobby is not consulted", async () => {
    delete process.env.APERTURE_DEPLOYMENT_MODE;
    await seed("run_self_pro", "pro");
    const runner = new CountingRunner();
    const result = await runScript(
      { userId: "run_self_pro", runner, files: FILES },
      "test",
      undefined,
      sql,
    );
    assert.equal(result.counted, true);
    assert.equal(runner.runs, 1);
  });

  it("hosted: Hobby is refused before the runner starts or a run is counted", async () => {
    process.env.APERTURE_DEPLOYMENT_MODE = "hosted";
    await seed("run_hosted_hobby", "hobby");
    const runner = new CountingRunner();
    const result = await runScript(
      { userId: "run_hosted_hobby", runner, files: FILES },
      "test",
      undefined,
      sql,
    );
    assert.equal(result.ran, false);
    assert.equal(result.counted, false);
    assert.equal(runner.runs, 0);
    assert.match(result.text, /not on this plan/);
  });

  it("hosted: Pro runs within quota and is refused once the monthly quota is spent", async () => {
    process.env.APERTURE_DEPLOYMENT_MODE = "hosted";
    await seed("run_hosted_pro", "pro");
    const runner = new CountingRunner();
    const ok = await runScript(
      { userId: "run_hosted_pro", runner, files: FILES },
      "test",
      undefined,
      sql,
    );
    assert.equal(ok.counted, true);
    assert.equal(runner.runs, 1);

    const period = new Date().toISOString().slice(0, 7);
    await db.query(
      "update user_settings set sandbox_runs_used = 70, sandbox_run_period = $2 where user_id = $1",
      ["run_hosted_pro", period],
    );
    const spent = await runScript(
      { userId: "run_hosted_pro", runner, files: FILES },
      "test",
      undefined,
      sql,
    );
    assert.equal(spent.counted, false);
    assert.equal(runner.runs, 1);
    assert.match(spent.text, /Out of sandbox runs/);
  });
});
