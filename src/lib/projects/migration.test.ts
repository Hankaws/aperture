import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("the multi-project migration preserves each existing saved workspace", async () => {
  const pg = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of files.filter((name) => name < "0028_multi_project_foundation.sql")) {
    await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  const originalFiles = { "src/index.ts": "export const answer = 42;\n" };
  await pg.query(
    `insert into user_workspaces (user_id, name, files, revision)
     values ($1, $2, $3::jsonb, $4)`,
    ["migration-user", "encrypted-name", JSON.stringify(originalFiles), 12],
  );
  await pg.exec(readFileSync(new URL("0028_multi_project_foundation.sql", dir), "utf8"));
  const projects = await pg.query<{
    id: string;
    user_id: string;
    name: string;
  }>(
    "select id, user_id, name from user_projects where user_id = $1",
    ["migration-user"],
  );
  assert.equal(projects.rows.length, 1);
  const hashes = await pg.query<{ hash: string }>("select md5($1) as hash", [
    "migration-user",
  ]);
  assert.equal(projects.rows[0]?.id, `prj_legacy_${hashes.rows[0]?.hash}`);
  assert.equal(projects.rows[0]?.name, "encrypted-name");
  const workspaces = await pg.query<{
    files: Record<string, string>;
    revision: number | bigint;
  }>(
    "select files, revision from project_workspaces where project_id = $1",
    [projects.rows[0]?.id],
  );
  assert.deepEqual(workspaces.rows[0]?.files, originalFiles);
  assert.equal(Number(workspaces.rows[0]?.revision), 12);
  await pg.close();
});
