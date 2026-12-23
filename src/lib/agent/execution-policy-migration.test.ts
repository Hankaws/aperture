import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("execution policies default open for compatibility and remain isolated by project", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table user_projects (
        id text primary key,
        user_id text not null,
        unique (user_id, id)
      );
    `);
    const migration = await readFile(
      new URL("../../../migrations/0031_project_execution_policies.sql", import.meta.url),
      "utf8",
    );
    await db.exec(migration);
    await db.query(
      "insert into user_projects (id, user_id) values ('project_a', 'user_1'), ('project_b', 'user_1')",
    );
    await db.query(
      `insert into project_execution_policies
        (user_id, project_id, allow_scripts, allow_external_network, allow_mcp, allow_background_jobs)
       values ('user_1', 'project_a', false, true, false, true)`,
    );
    const rows = await db.query<{
      project_id: string;
      allow_scripts: boolean;
      allow_external_network: boolean;
      allow_mcp: boolean;
      allow_background_jobs: boolean;
    }>(`
      select p.id as project_id,
             coalesce(ep.allow_scripts, true) as allow_scripts,
             coalesce(ep.allow_external_network, true) as allow_external_network,
             coalesce(ep.allow_mcp, true) as allow_mcp,
             coalesce(ep.allow_background_jobs, true) as allow_background_jobs
      from user_projects p
      left join project_execution_policies ep
        on ep.user_id = p.user_id and ep.project_id = p.id
      order by p.id
    `);
    assert.deepEqual(rows.rows, [
      {
        project_id: "project_a",
        allow_scripts: false,
        allow_external_network: true,
        allow_mcp: false,
        allow_background_jobs: true,
      },
      {
        project_id: "project_b",
        allow_scripts: true,
        allow_external_network: true,
        allow_mcp: true,
        allow_background_jobs: true,
      },
    ]);
  } finally {
    await db.close();
  }
});
