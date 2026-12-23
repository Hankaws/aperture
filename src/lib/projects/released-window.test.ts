import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";

const dir = new URL("../../../migrations/", import.meta.url);

/** The schema as the released version left it, then migrated up to `through`. */
async function upgrading() {
  const db = new PGlite();
  const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  let next = 0;
  const migrate = async (through: string) => {
    for (; files[next] && files[next].slice(0, 4) <= through; next++)
      await db.exec(await readFile(new URL(files[next], dir), "utf8"));
  };
  await migrate("0024");
  return {
    db,
    migrate,
    /** The released app's own two statements. */
    first: (owner: string, text: string) =>
      db.query(
        `insert into user_workspaces (user_id, name, files, revision, updated_at)
         values ($1, 'Work', jsonb_build_object('a.ts', $2::text), 1, now()) on conflict (user_id) do nothing`,
        [owner, text],
      ),
    save: (owner: string, text: string) =>
      db.query(
        `update user_workspaces set files = jsonb_build_object('a.ts', $2::text),
         revision = revision + 1, updated_at = now() where user_id = $1`,
        [owner, text],
      ),
    /** The new app's save. */
    edit: (owner: string, text: string) =>
      db.query(
        `update project_workspaces set files = jsonb_build_object('a.ts', $2::text),
         revision = revision + 1, updated_at = now()
         where project_id = 'prj_legacy_' || md5($1) and user_id = $1`,
        [owner, text],
      ),
    projects: async (owner: string) =>
      (
        await db.query<{ text: string }>(
          `select w.files->>'a.ts' as text from user_projects p
           join project_workspaces w on w.project_id = p.id and w.user_id = p.user_id
           where p.user_id = $1 order by p.updated_at desc`,
          [owner],
        )
      ).rows.map((row) => row.text),
  };
}

test("what the released version saves during a deploy reaches the project the new one opens", async () => {
  const up = await upgrading();
  try {
    for (const owner of ["ann", "bob", "cat"]) await up.first(owner, `${owner} 1`);
    await up.migrate("0049");
    // Between the copy and the trigger: an edit, and somebody's first save.
    await up.save("ann", "ann 2");
    await up.first("dan", "dan 1");
    await up.migrate("0050");
    assert.deepEqual(await up.projects("ann"), ["ann 2"]);
    assert.deepEqual(await up.projects("dan"), ["dan 1"]);
    // From then on.
    await up.save("ann", "ann 3");
    await up.save("ann", "ann 4");
    await up.save("dan", "dan 2");
    await up.first("eve", "eve 1");
    assert.deepEqual(await up.projects("ann"), ["ann 4"]);
    assert.deepEqual(await up.projects("dan"), ["dan 2"]);
    assert.deepEqual(await up.projects("eve"), ["eve 1"]);
    // Nobody else's work moved, and nobody got a second copy.
    assert.deepEqual(await up.projects("bob"), ["bob 1"]);
    assert.deepEqual(await up.projects("cat"), ["cat 1"]);
  } finally {
    await up.db.close();
  }
});

test("neither version overwrites the other, even when both reach the same revision", async () => {
  const up = await upgrading();
  try {
    await up.first("ann", "base");
    await up.migrate("0050");
    await up.edit("ann", "new app"); // both copies: revision 1, then project 2
    await up.save("ann", "old app"); // workspace 2, so the revisions now agree
    assert.deepEqual((await up.projects("ann")).sort(), ["new app", "old app"]);
    await up.save("ann", "old app again"); // follows its own copy, not the edited one
    assert.deepEqual((await up.projects("ann")).sort(), ["new app", "old app again"]);
  } finally {
    await up.db.close();
  }
});

test("work edited in the new version before the catch-up is kept beside the released version's", async () => {
  const up = await upgrading();
  try {
    await up.first("ann", "base");
    await up.first("bob", "base");
    await up.migrate("0049");
    await up.edit("ann", "new app");
    await up.save("ann", "old app");
    await up.edit("bob", "only the new app");
    await up.migrate("0050");
    assert.deepEqual((await up.projects("ann")).sort(), ["new app", "old app"]);
    assert.deepEqual(await up.projects("bob"), ["only the new app"]);
  } finally {
    await up.db.close();
  }
});

test("re-encrypting either copy is not a save, and does not separate them", async () => {
  const up = await upgrading();
  try {
    await up.first("ann", "base");
    await up.migrate("0050");
    await up.db.exec(`update user_workspaces set files = '{"a.ts":"base, resealed"}'`);
    await up.db.exec(`update project_workspaces set files = '{"a.ts":"base, sealed again"}'`);
    assert.deepEqual(await up.projects("ann"), ["base, sealed again"]);
    await up.save("ann", "next");
    assert.deepEqual(await up.projects("ann"), ["next"]);
    await up.edit("ann", "new app");
    await up.db.exec(`update user_workspaces set files = '{"a.ts":"next, resealed"}'`);
    assert.deepEqual(await up.projects("ann"), ["new app"]);
  } finally {
    await up.db.close();
  }
});

test("an account deleted by the released version leaves no project behind and stays deleted", async () => {
  const up = await upgrading();
  try {
    for (const owner of ["ann", "bob"]) {
      await up.db.query(
        `insert into "user"("id","name","email","emailVerified") values ($1,$1,$1||'@example.test',true)`,
        [owner],
      );
      await up.first(owner, `${owner} 1`);
    }
    await up.migrate("0050");
    // The released version's own order: known tables first, the identity last.
    for (const owner of ["ann"]) {
      await up.db.query("delete from user_workspaces where user_id = $1", [owner]);
      await up.db.query("delete from user_settings where user_id = $1", [owner]);
      await up.db.query('delete from "user" where "id" = $1', [owner]);
    }
    assert.deepEqual(await up.projects("ann"), []);
    assert.deepEqual(await up.projects("bob"), ["bob 1"]);
    await assert.rejects(up.first("ann", "back again"), /Account has been deleted/);
    await up.save("bob", "bob 2");
    assert.deepEqual(await up.projects("bob"), ["bob 2"]);
  } finally {
    await up.db.close();
  }
});
