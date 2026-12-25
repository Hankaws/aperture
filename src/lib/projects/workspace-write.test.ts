import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { MAX_ACCOUNT_BYTES, NO_SPACE, TOO_MANY_PROJECTS } from "./limits.ts";
import { addProject, writeWorkspace } from "./workspace-write.ts";

/** A database with every migration run and two people in it, and `sql` as the server has it. */
async function database() {
  const pg = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  const files = readdirSync(dir).filter((name) => name.endsWith(".sql"));
  for (const file of files.sort()) await pg.exec(readFileSync(new URL(file, dir), "utf8"));
  await pg.exec(`
    insert into "user"(id,name,email,"emailVerified")
      values ('ann','Ann','ann@example.test',true),('bob','Bob','bob@example.test',true)
  `);
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.reduce((all, part, i) => `${all}$${i}${part}`);
    return (await pg.query(text, values)).rows;
  }) as unknown as Sql;
  return { pg, sql };
}

test("a save writes the files and the project's date together, or neither", async () => {
  const { pg, sql } = await database();
  try {
    await pg.exec(`
      insert into user_projects(id,user_id,name,updated_at)
        values ('prj_a','ann','Same','2020-01-01'),('prj_other','ann','Other','2020-01-01'),
               ('prj_b','bob','Same','2020-01-01');
      insert into project_workspaces(project_id,user_id,files,revision)
        values ('prj_a','ann','{"a.ts":"old"}',3),('prj_other','ann','{}',3),('prj_b','bob','{}',3);
    `);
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

test("an account makes projects up to its number, and one it deletes makes room", async () => {
  const { pg, sql } = await database();
  try {
    const add = (id: string, userId = "ann") =>
      addProject<{ id: string; name: string }>(sql, { id, userId, name: `Name ${id}` }, 2);
    const first = await add("prj_1");
    assert.deepEqual([first?.id, first?.name], ["prj_1", "Name prj_1"]);
    assert.ok(await add("prj_2"));
    assert.equal(await add("prj_3"), null);
    assert.ok(await add("prj_4", "bob"), "another account has its own number");
    await pg.exec("delete from user_projects where id = 'prj_1'");
    assert.ok(await add("prj_5"));
    // Each has a place for its files from the start, and a refused one leaves nothing behind.
    const { rows } = await pg.query(
      "select project_id, revision::int as revision from project_workspaces order by project_id",
    );
    assert.deepEqual(
      rows,
      ["prj_2", "prj_4", "prj_5"].map((project_id) => ({ project_id, revision: 1 })),
    );
  } finally {
    await pg.close();
  }
});

test("an account's projects share one room, and a save that takes no more of it is always kept", async () => {
  const { pg, sql } = await database();
  try {
    // Text the database cannot pack, as sealed text is.
    const files = (length: number) =>
      JSON.stringify(randomBytes(length).toString("base64url").slice(0, length));
    const revisions = new Map<string, number>();
    const save = async (projectId: string, length: number, userId = "ann", room = 20_000) => {
      const baseRevision = revisions.get(projectId) ?? 1;
      const revision = await writeWorkspace(
        sql,
        { userId, projectId, files: files(length), baseRevision },
        room,
      );
      if (revision !== null) revisions.set(projectId, revision);
      return revision !== null;
    };
    for (const id of ["prj_1", "prj_2"]) await addProject(sql, { id, userId: "ann", name: "x" });
    await addProject(sql, { id: "prj_3", userId: "bob", name: "x" });
    assert.equal(await save("prj_1", 12_000), true);
    assert.equal(await save("prj_2", 9_000), false, "together they would take 21,000");
    assert.equal(await save("prj_2", 7_000), true);
    assert.equal(await save("prj_3", 12_000, "bob"), true, "another account has its own room");
    assert.equal(await save("prj_1", 14_000), false);
    // An account that is past its room already loses nothing, and can make its projects smaller.
    assert.equal(await save("prj_1", 11_000, "ann", 5_000), true);
    assert.equal(await save("prj_1", 11_500, "ann", 5_000), false);
    const { rows } = await pg.query<{ kept: number }>(
      "select length(files #>> '{}') as kept from project_workspaces order by project_id",
    );
    assert.deepEqual(
      rows.map((row) => row.kept),
      [11_000, 7_000, 12_000],
    );
  } finally {
    await pg.close();
  }
});

test("a refusal says what is full and where to make room", () => {
  const makeRoom = "Delete one you no longer need in Settings, under Plan.";
  assert.equal(
    TOO_MANY_PROJECTS,
    `Your account keeps up to 200 projects, and has that many. ${makeRoom}`,
  );
  assert.equal(NO_SPACE, `Your saved projects take up the 100 MB your account has. ${makeRoom}`);
  // A project is 2.5 MB at most, and a third more once it is sealed: many of the largest fit.
  assert.ok(MAX_ACCOUNT_BYTES >= 25 * 2_500_000 * (4 / 3));
});
