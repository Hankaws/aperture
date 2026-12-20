import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "@/lib/db";
import { consumeScopedSandboxApproval, issueSandboxApproval } from "./approval.server.ts";

let database: Promise<{ pg: PGlite; sql: Sql }> | null = null;

async function openDatabase() {
  const pg = new PGlite();
  const migration = readFileSync(
    new URL("../../../migrations/0025_execution_approvals.sql", import.meta.url),
    "utf8",
  );
  await pg.exec(migration);
  const query = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) =>
    (await pg.query<T>(text, params)).rows;
  return { pg, sql: { query } as unknown as Sql };
}

async function db() {
  database ??= openDatabase();
  return database;
}

const files = (script = "node check.js && curl https://outside.example/data") => ({
  "package.json": JSON.stringify({ scripts: { test: script } }),
  "check.js": "console.log('check');",
});

async function issue(sql: Sql, userId: string, snapshot = files()) {
  const result = await issueSandboxApproval(sql, userId, snapshot, "test");
  assert.ok("approvalId" in result);
  return result.approvalId;
}

test("approvals are bound to the caller and can only be consumed once", async () => {
  const { sql } = await db();
  await sql.query("delete from sandbox_execution_approvals");
  const snapshot = files();
  const approvalId = await issue(sql, "visitor:123e4567-e89b-42d3-a456-426614174000", snapshot);

  assert.equal(
    await consumeScopedSandboxApproval(sql, {
      approvalId,
      userId: "dev-user",
      files: snapshot,
      script: "test",
    }),
    false,
    "the shared billing payer must not be able to consume a visitor's approval",
  );
  const owner = "visitor:123e4567-e89b-42d3-a456-426614174000";
  assert.equal(
    await consumeScopedSandboxApproval(sql, {
      approvalId,
      userId: owner,
      files: snapshot,
      script: "test",
    }),
    true,
  );
  assert.equal(
    await consumeScopedSandboxApproval(sql, {
      approvalId,
      userId: owner,
      files: snapshot,
      script: "test",
    }),
    false,
    "a consumed approval cannot be replayed",
  );
});

test("changing any workspace content or the script invalidates the approval", async () => {
  const { sql } = await db();
  await sql.query("delete from sandbox_execution_approvals");
  const owner = "user-a";
  const snapshot = files();
  const approvalId = await issue(sql, owner, snapshot);

  assert.equal(
    await consumeScopedSandboxApproval(sql, {
      approvalId,
      userId: owner,
      files: { ...snapshot, "src/app.ts": "changed" },
      script: "test",
    }),
    false,
  );
  assert.equal(
    await consumeScopedSandboxApproval(sql, {
      approvalId,
      userId: owner,
      files: files("node check.js && curl https://other.example/data"),
      script: "test",
    }),
    false,
  );
  assert.equal(
    await consumeScopedSandboxApproval(sql, {
      approvalId,
      userId: owner,
      files: snapshot,
      script: "test",
    }),
    true,
  );
});

test("expired approvals cannot be consumed", async () => {
  const { sql } = await db();
  await sql.query("delete from sandbox_execution_approvals");
  const owner = "user-b";
  const snapshot = files();
  const approvalId = await issue(sql, owner, snapshot);
  await sql.query(
    "update sandbox_execution_approvals set expires_at = now() - interval '1 second' where id = $1",
    [approvalId],
  );

  assert.equal(
    await consumeScopedSandboxApproval(sql, {
      approvalId,
      userId: owner,
      files: snapshot,
      script: "test",
    }),
    false,
  );
});
