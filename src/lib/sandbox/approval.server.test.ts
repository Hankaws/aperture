import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "@/lib/db";
import { runScript } from "./run.server.ts";
import type { RunRequest, SandboxRunner } from "./runner.ts";
import { SANDBOX_ALLOWED_DOMAINS } from "./policy.ts";
import { consumeScopedSandboxApproval, issueSandboxApproval } from "./approval.server.ts";

test("durable scoped approvals on the complete migration stack are single-use and fail closed", async () => {
  const pg = new PGlite();
  try {
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const path of (await readdir(dir)).filter((p) => p.endsWith(".sql")).sort())
      await pg.exec(await readFile(new URL(path, dir), "utf8"));
    await pg.exec(
      "insert into user_projects(id,user_id,name) values ('prj_first','owner','Same'),('prj_second','owner','Same'),('prj_foreign','other','Same')",
    );
    const query = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
      (await pg.query<T>(text, params)).rows;
    const sql = { query } as unknown as Sql;
    const files = {
      "package.json": JSON.stringify({
        scripts: { test: "node check.js && curl https://outside.example/data" },
      }),
      "check.js": "console.log(1)",
    };
    const scope = { userId: "owner", projectId: "prj_first", files, script: "test" };
    async function issue(extra = {}) {
      const result = await issueSandboxApproval(sql, { ...scope, ...extra });
      assert.ok("approvalId" in result, JSON.stringify(result));
      return result.approvalId;
    }
    const approvalId = await issue();
    const attempt = { ...scope, approvalId };
    assert.equal(await consumeScopedSandboxApproval(sql, { ...attempt, userId: "other" }), false);
    assert.equal(
      await consumeScopedSandboxApproval(sql, { ...attempt, projectId: "prj_second" }),
      false,
    );
    assert.equal(await consumeScopedSandboxApproval(sql, { ...attempt, projectId: null }), false);
    assert.equal(
      await consumeScopedSandboxApproval(sql, {
        ...attempt,
        files: { ...files, "check.js": "changed" },
      }),
      false,
    );
    assert.equal(
      await consumeScopedSandboxApproval(sql, {
        ...attempt,
        files: {
          ...files,
          "package.json": JSON.stringify({ scripts: { test: "curl https://other.example/data" } }),
        },
      }),
      false,
    );
    const concurrent = await Promise.all([
      consumeScopedSandboxApproval(sql, attempt),
      consumeScopedSandboxApproval(sql, attempt),
    ]);
    assert.deepEqual(concurrent.sort(), [false, true]);
    assert.equal(await consumeScopedSandboxApproval(sql, attempt), false);
    // An approval given before a database recovery is refused, though its row and expiry are good.
    const beforeRecovery = await issue();
    await pg.exec(
      "insert into credential_recovery(recovery_id,not_before) values (gen_random_uuid(),clock_timestamp())",
    );
    const restored = { ...scope, approvalId: beforeRecovery };
    assert.equal(await consumeScopedSandboxApproval(sql, restored), false);
    // Its project is held as well, until the owner confirms the restored settings.
    assert.ok("error" in (await issueSandboxApproval(sql, scope)));
    await pg.exec("update user_projects set policies_confirmed_at=now() where id='prj_first'");
    const afterRecovery = { ...scope, approvalId: await issue() };
    assert.equal(await consumeScopedSandboxApproval(sql, afterRecovery), true);
    await pg.exec("delete from credential_recovery");
    // Exercise the actual quota/authorization/runner boundary on a disposable database.
    await pg.exec(
      "insert into user_settings(user_id,plan,usage_month) values ('owner','pro','2026-12')",
    );
    const seen: RunRequest[] = [];
    const runner: SandboxRunner = {
      name: "fixture",
      async run(request) {
        seen.push(request);
        return { ok: true, passed: true, steps: [] };
      },
    };
    const fresh = await issue();
    const run = { ...scope, runner, approvalId: fresh };
    const wrong = await runScript({ ...run, projectId: "prj_second" }, "test", undefined, sql);
    assert.equal(wrong.counted, false);
    assert.equal(seen.length, 0);
    const success = await runScript(run, "test", undefined, sql);
    assert.equal(success.counted, true);
    assert.equal(success.ran, true);
    assert.deepEqual(seen[0]!.network, [...SANDBOX_ALLOWED_DOMAINS, "outside.example"]);
    assert.deepEqual(seen[0]!.files, files);
    assert.equal(seen[0]!.approved, true);
    const replay = await runScript(run, "test", undefined, sql);
    assert.equal(replay.counted, false);
    assert.equal(seen.length, 1);
    const registryFiles = { "package.json": JSON.stringify({ scripts: { test: "node --test" } }) };
    // A project held after a recovery runs nothing, not even a script that needs no approval.
    await pg.exec(
      "insert into credential_recovery(recovery_id,not_before) values (gen_random_uuid(),clock_timestamp())",
    );
    const held = await runScript({ ...run, files: registryFiles }, "test", undefined, sql);
    assert.equal(held.ran, false);
    assert.match(held.text, /execution policy/);
    assert.equal(seen.length, 1);
    await pg.exec("delete from credential_recovery");
    await pg.exec(
      "insert into project_execution_policies(user_id,project_id,allow_scripts) values ('owner','prj_second',false)",
    );
    assert.equal(
      (
        await runScript(
          { ...run, projectId: "prj_second", files: registryFiles },
          "test",
          undefined,
          sql,
        )
      ).counted,
      false,
    );
    assert.equal(seen.length, 1);
    const [usage] = (
      await pg.query<{ sandbox_runs_used: number }>(
        "select sandbox_runs_used from user_settings where user_id='owner'",
      )
    ).rows;
    assert.equal(usage!.sandbox_runs_used, 1);
    await pg.exec("delete from project_execution_policies where project_id='prj_second'");
    const expired = await issue();
    await pg.query(
      "update sandbox_execution_approvals set expires_at=now()-interval '1 second' where id=$1",
      [expired],
    );
    assert.equal(await consumeScopedSandboxApproval(sql, { ...scope, approvalId: expired }), false);
    const revoked = await issue();
    await pg.query("update sandbox_execution_approvals set revoked_at=now() where id=$1", [
      revoked,
    ]);
    assert.equal(await consumeScopedSandboxApproval(sql, { ...scope, approvalId: revoked }), false);
    const blocked = await issue();
    await pg.exec(
      "insert into project_execution_policies(user_id,project_id,allow_external_network) values ('owner','prj_first',false)",
    );
    assert.equal(await consumeScopedSandboxApproval(sql, { ...scope, approvalId: blocked }), false);
    assert.ok("error" in (await issueSandboxApproval(sql, scope)));
    assert.ok("error" in (await issueSandboxApproval(sql, { ...scope, projectId: "prj_foreign" })));
    assert.ok("error" in (await issueSandboxApproval(sql, { ...scope, projectId: "prj_missing" })));
    await pg.exec(
      "update project_execution_policies set allow_external_network=true,allow_scripts=false where project_id='prj_first'",
    );
    assert.equal(await consumeScopedSandboxApproval(sql, { ...scope, approvalId: blocked }), false);
    assert.ok("error" in (await issueSandboxApproval(sql, scope)));
    const local = await issue({ projectId: null, userId: "visitor:abc" });
    assert.equal(
      await consumeScopedSandboxApproval(sql, {
        ...scope,
        projectId: null,
        userId: "dev-user",
        approvalId: local,
      }),
      false,
    );
    assert.equal(
      await consumeScopedSandboxApproval(sql, {
        ...scope,
        projectId: null,
        userId: "visitor:abc",
        approvalId: local,
      }),
      true,
    );
    const second = await issue({ projectId: "prj_second" });
    await pg.exec("delete from user_projects where id='prj_second'");
    assert.equal(
      await consumeScopedSandboxApproval(sql, {
        ...scope,
        projectId: "prj_second",
        approvalId: second,
      }),
      false,
    );
  } finally {
    await pg.close();
  }
});
