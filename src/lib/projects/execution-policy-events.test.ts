import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("policy changes append isolated snapshots and skip no-op updates", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table user_projects (
        id text primary key,
        user_id text not null,
        unique (user_id, id)
      );
    `);
    for (const file of [
      "0031_project_execution_policies.sql",
      "0032_project_execution_policy_events.sql",
    ]) {
      const migration = await readFile(
        new URL(`../../../migrations/${file}`, import.meta.url),
        "utf8",
      );
      await db.exec(migration);
    }
    await db.query(
      "insert into user_projects (id, user_id) values ('project_a', 'user_1'), ('project_b', 'user_1')",
    );

    async function save(projectId: string, flags: [boolean, boolean, boolean, boolean]) {
      const [scripts, network, mcp, background] = flags;
      const rows = await db.query<{ changed: boolean }>(
        `
          with owned as (
            select user_id, id from user_projects
            where id = $1 and user_id = $2
          ), saved as (
            insert into project_execution_policies (
              user_id, project_id, allow_scripts, allow_external_network,
              allow_mcp, allow_background_jobs, updated_at
            )
            select user_id, id, $3, $4, $5, $6, now() from owned
            on conflict (user_id, project_id) do update
              set allow_scripts = excluded.allow_scripts,
                  allow_external_network = excluded.allow_external_network,
                  allow_mcp = excluded.allow_mcp,
                  allow_background_jobs = excluded.allow_background_jobs,
                  updated_at = now()
              where (project_execution_policies.allow_scripts,
                     project_execution_policies.allow_external_network,
                     project_execution_policies.allow_mcp,
                     project_execution_policies.allow_background_jobs)
                is distinct from
                    (excluded.allow_scripts, excluded.allow_external_network,
                     excluded.allow_mcp, excluded.allow_background_jobs)
            returning user_id, project_id, allow_scripts, allow_external_network,
                      allow_mcp, allow_background_jobs
          ), logged as (
            insert into project_execution_policy_events (
              user_id, project_id, allow_scripts, allow_external_network,
              allow_mcp, allow_background_jobs
            )
            select user_id, project_id, allow_scripts, allow_external_network,
                   allow_mcp, allow_background_jobs
            from saved
            returning id
          )
          select exists(select 1 from saved) as changed from owned
        `,
        ["project_a", "user_1", scripts, network, mcp, background],
      );
      return rows.rows[0]?.changed ?? false;
    }

    assert.equal(await save("project_a", [false, true, false, true]), true);
    assert.equal(await save("project_a", [false, true, false, true]), false);
    assert.equal(await save("project_a", [true, false, false, true]), true);

    const events = await db.query<{
      project_id: string;
      allow_scripts: boolean;
      allow_external_network: boolean;
      allow_mcp: boolean;
      allow_background_jobs: boolean;
    }>(`
      select project_id, allow_scripts, allow_external_network,
             allow_mcp, allow_background_jobs
      from project_execution_policy_events
      where user_id = 'user_1' and project_id = 'project_a'
      order by id asc
    `);
    assert.deepEqual(events.rows, [
      {
        project_id: "project_a",
        allow_scripts: false,
        allow_external_network: true,
        allow_mcp: false,
        allow_background_jobs: true,
      },
      {
        project_id: "project_a",
        allow_scripts: true,
        allow_external_network: false,
        allow_mcp: false,
        allow_background_jobs: true,
      },
    ]);

    const otherProject = await db.query(
      "select id from project_execution_policy_events where project_id = 'project_b'",
    );
    assert.equal(otherProject.rows.length, 0);
  } finally {
    await db.close();
  }
});
