import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { writeWorkspace } from "./workspace-write.ts";

test("a save writes the files and the project's date together, or neither", async () => {
  const pg = new PGlite();
  try {
    const dir = new URL("../../../migrations/", import.meta.url);
    const files = readdirSync(dir).filter((name) => name.endsWith(".sql"));
    for (const file of files.sort()) await pg.exec(readFileSync(new URL(file, dir), "utf8"));
    await pg.exec(`
      insert into "user"(id,name,email,"emailVerified")
        values ('ann','Ann','ann@example.test',true),('bob','Bob','bob@example.test',true);
      insert into user_projects(id,user_id,name,updated_at)
        values ('prj_a','ann','Same','2020-01-01'),('prj_other','ann','Other','2020-01-01'),
               ('prj_b','bob','Same','2020-01-01');
      insert into project_workspaces(project_id,user_id,files,revision)
        values ('prj_a','ann','{"a.ts":"old"}',3),('prj_other','ann','{}',3),('prj_b','bob','{}',3);
    `);
    const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const text = strings.reduce((all, part, i) => `${all}$${i}${part}`);
      return (await pg.query(text, values)).rows;
    }) as unknown as Sql;
    const save = (userId: string, projectId: string, text: string, baseRevision: number) =>
      writeWorkspace(sql, {
        userId,
        projectId,
        files: JSON.stringify({ "a.ts": text }),
        baseRevision,
      });
    const rows = async () =>
      (
        await pg.query(`
          select p.id, w.files->>'a.ts' as text, w.revision::int as revision,
                 p.updated_at > '2020-01-02' as dated
          from user_projects p join project_workspaces w on w.project_id = p.id order by p.id
        `)
      ).rows;
    const others = [
      { id: "prj_b", text: null, revision: 3, dated: false },
      { id: "prj_other", text: null, revision: 3, dated: false },
    ];
    const before = [{ id: "prj_a", text: "old", revision: 3, dated: false }, ...others];

    // An older revision, another owner's project and one that does not exist change nothing.
    assert.equal(await save("ann", "prj_a", "late", 2), null);
    assert.equal(await save("bob", "prj_a", "theirs", 3), null);
    assert.equal(await save("ann", "prj_none", "lost", 3), null);
    assert.deepEqual(await rows(), before);

    // The date cannot be written: then the files are not saved either.
    await pg.exec(`
      create function refuse() returns trigger language plpgsql
        as $$ begin raise exception 'refused'; end $$;
      create trigger refuse before update on user_projects for each row execute function refuse();
    `);
    await assert.rejects(save("ann", "prj_a", "half", 3), /refused/);
    assert.deepEqual(await rows(), before);
    await pg.exec("alter table user_projects disable trigger refuse");

    assert.equal(await save("ann", "prj_a", "new", 3), 4);
    assert.deepEqual(await rows(), [
      { id: "prj_a", text: "new", revision: 4, dated: true },
      ...others,
    ]);
  } finally {
    await pg.close();
  }
});
