import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

test("the ordered migration stack upgrades existing workspaces and jobs without losing their data", async () => {
  const pg = new PGlite();
  try {
    const dir = new URL("../../../migrations/", import.meta.url);
    const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
    const apply = async (name: string) => pg.exec(await readFile(new URL(name, dir), "utf8"));
    for (const file of files.filter((name) => name < "0026_")) await apply(file);
    // Seed the previous single-workspace schema before the project migration.
    await pg.exec(`insert into sandbox_execution_approvals(id,user_id,script,script_sha256,workspace_sha256,hosts,expires_at)
      values ('old-grant','owner-a','test','old','old',array['outside.example'],now()+interval '5 minutes')`);
    await pg.exec(`
      insert into user_workspaces(user_id,name,files,revision)
      values ('owner-a','Same name','{"a.ts":"A"}',7), ('owner-b','Same name','{"b.ts":"B"}',11);
      insert into user_jobs(id,user_id,kind,instruction,status,result_text)
      values ('old-a','owner-a','composer','legacy','done','kept'),
             ('old-b','owner-b','composer','legacy','queued',null);
    `);
    for (const file of files.filter((name) => name >= "0026_")) await apply(file);
    const grants = (await pg.query("select id from sandbox_execution_approvals")).rows;
    assert.deepEqual(grants, [], "pre-project approvals require fresh consent");
    const projects = (
      await pg.query(`
      select p.user_id,p.name,w.files,w.revision
      from user_projects p join project_workspaces w on w.project_id=p.id and w.user_id=p.user_id
      order by p.user_id
    `)
    ).rows;
    assert.deepEqual(projects, [
      { user_id: "owner-a", name: "Same name", files: { "a.ts": "A" }, revision: 7 },
      { user_id: "owner-b", name: "Same name", files: { "b.ts": "B" }, revision: 11 },
    ]);
    const jobs = (
      await pg.query(`
      select id,project_id,status,result_text,result_memory_receipt
      from user_jobs where id in ('old-a','old-b') order by id
    `)
    ).rows;
    assert.deepEqual(jobs, [
      {
        id: "old-a",
        project_id: null,
        status: "done",
        result_text: "kept",
        result_memory_receipt: null,
      },
      {
        id: "old-b",
        project_id: null,
        status: "queued",
        result_text: null,
        result_memory_receipt: null,
      },
    ]);
    await assert.rejects(
      pg.exec(
        `update user_jobs set project_id=(select id from user_projects where user_id='owner-b') where id='old-a'`,
      ),
      /foreign key constraint/,
    );
    await assert.rejects(
      pg.exec(`update user_jobs set result_memory_receipt='invalid' where id='old-b'`),
      /check constraint/,
    );
  } finally {
    await pg.close();
  }
});
