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
  it("refuses hosted checks even when an old database claims a paid plan", async () => {
    for (const plan of ["hobby", "pro", "team"]) {
      const id = "pgl_" + plan;
      await seed(id, plan);
      const result = await authorizeHostedPrCheck(id, { env: HOSTED, database: sql });
      assert.equal(result.ok, false);
      if (!result.ok) assert.equal(result.code, "entitlement_required");
    }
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
    const team = await authorizeBackgroundJobStart("pgl_jobs_team", { env: HOSTED, database: sql });
    assert.equal(team.ok, false);
    if (!team.ok) assert.equal(team.code, "concurrency_limit_reached");
  });

  it("counts only the imported account's queued or running jobs and permits the first", async () => {
    await seed("legacy_job_other", "team");
    await addJob("legacy_job_other", "legacy_other_running", "running", 0);
    for (const plan of ["pro", "team"]) {
      const userId = `legacy_job_${plan}`;
      await seed(userId, plan);
      const deps = { env: HOSTED, database: sql };
      assert.deepEqual(await authorizeBackgroundJobStart(userId, deps), {
        ok: true,
        enforced: true,
      });
      const jobId = `legacy_job_${plan}_queued`;
      await addJob(userId, jobId, "queued", 0);
      const result = await authorizeBackgroundJobStart(userId, deps);
      assert.equal(result.ok, false);
      if (!result.ok) {
        assert.equal(result.code, "concurrency_limit_reached");
        assert.equal(result.status, 429);
        assert.match(result.error, /1 of 1/);
      }
      await db.query("update user_jobs set status='done' where id=$1", [jobId]);
      assert.deepEqual(await authorizeBackgroundJobStart(userId, deps), {
        ok: true,
        enforced: true,
      });
    }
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

  it("ignores stored paid plans in either deployment before a runner starts", async () => {
    for (const mode of ["self-hosted", "hosted"]) {
      process.env.APERTURE_DEPLOYMENT_MODE = mode;
      const userId = "legacy_" + mode;
      await seed(userId, "pro");
      await db.query(
        "update user_settings set billing_subscription_id='old', billing_status='active' where user_id=$1",
        [userId],
      );
      const runner = new CountingRunner();
      const result = await runScript({ userId, runner, files: FILES }, "test", undefined, sql);
      assert.equal(result.counted, false);
      assert.equal(runner.runs, 0);
      assert.equal(
        (await authorizeHostedPrCheck(userId, { env: HOSTED, database: sql })).ok,
        false,
      );
    }
  });

  it("leaves imported user and organization sandbox counters unchanged across allowance periods", async () => {
    await db.query(
      "insert into billing_orgs(id, seats, sandbox_runs_used, sandbox_run_period) values ('legacy_org', 3, 120, '2025-11')",
    );
    const counters = async (userId: string) => ({
      user: (
        await db.query(
          "select sandbox_runs_used, sandbox_run_period, sandbox_run_day from user_settings where user_id=$1",
          [userId],
        )
      ).rows,
      org: (
        await db.query(
          "select sandbox_runs_used, sandbox_run_period from billing_orgs where id='legacy_org'",
        )
      ).rows,
    });
    for (const mode of ["self-hosted", "hosted"]) {
      process.env.APERTURE_DEPLOYMENT_MODE = mode;
      for (const plan of ["pro", "team"]) {
        const userId = `legacy_counter_${mode}_${plan}`;
        await seed(userId, plan, {
          sandbox_runs_used: plan === "pro" ? 0 : 9,
          sandbox_run_period: "2025-11",
          sandbox_run_day: "2025-11-12",
          billing_subscription_id: `sub_${userId}`,
          billing_status: "active",
        });
        if (plan === "team") {
          await db.query("update user_settings set billing_org_id='legacy_org' where user_id=$1", [
            userId,
          ]);
          await db.query(
            "insert into billing_org_members(org_id,user_id,role) values ('legacy_org',$1,'member')",
            [userId],
          );
        }
        const before = await counters(userId);
        assert.equal(before.user.length, 1);
        assert.equal(before.org.length, 1);
        const runner = new CountingRunner();
        for (const period of [new Date().toISOString().slice(0, 7), "2025-11"]) {
          await db.query("update user_settings set sandbox_run_period=$2 where user_id=$1", [
            userId,
            period,
          ]);
          if (plan === "team")
            await db.query("update billing_orgs set sandbox_run_period=$2 where id=$1", [
              "legacy_org",
              period,
            ]);
          const prior = await counters(userId);
          const result = await runScript({ userId, runner, files: FILES }, "test", undefined, sql);
          assert.deepEqual(
            { ran: result.ran, counted: result.counted, passed: result.passed },
            { ran: false, counted: false, passed: false },
          );
          assert.match(result.text, /not on this plan/);
          assert.equal(runner.runs, 0);
          assert.deepEqual(await counters(userId), prior);
        }
      }
    }
  });

  it("keeps project ownership and execution policy ahead of the community runner denial", async () => {
    process.env.APERTURE_DEPLOYMENT_MODE = "hosted";
    const userId = "legacy_policy_owner";
    const other = "legacy_policy_other";
    await seed(userId, "pro", { sandbox_runs_used: 5, sandbox_run_period: "2025-11" });
    await seed(other, "team", { sandbox_runs_used: 8, sandbox_run_period: "2025-11" });
    await db.query(
      "insert into user_projects(id,user_id,name) values ('prj_policy_denied',$1,'Denied'),('prj_policy_allowed',$1,'Allowed'),('prj_policy_other',$2,'Other')",
      [userId, other],
    );
    await db.query(
      "insert into project_execution_policies(user_id,project_id,allow_scripts) values ($1,'prj_policy_denied',false),($1,'prj_policy_allowed',true)",
      [userId],
    );
    const usage = async () =>
      (
        await db.query(
          "select user_id,sandbox_runs_used,sandbox_run_period from user_settings where user_id in ($1,$2) order by user_id",
          [userId, other],
        )
      ).rows;
    const before = await usage();
    assert.equal(before.length, 2);
    const runner = new CountingRunner();
    for (const projectId of [
      "prj_policy_denied",
      "prj_policy_other",
      "prj_policy_missing",
      "prj_policy_allowed",
    ]) {
      const result = await runScript(
        { userId, projectId, runner, files: FILES },
        "test",
        undefined,
        sql,
      );
      assert.deepEqual(
        { ran: result.ran, counted: result.counted, passed: result.passed },
        { ran: false, counted: false, passed: false },
      );
      if (projectId === "prj_policy_allowed") assert.match(result.text, /not on this plan/);
      else assert.match(result.text, /execution policy or unavailable project/);
      assert.equal(runner.runs, 0);
      assert.deepEqual(await usage(), before);
    }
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
});
