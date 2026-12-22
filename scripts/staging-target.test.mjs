import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  claimStagingDatabase,
  createStagingAccounts,
  stagingConfiguration,
} from "./staging-target.mjs";

const ID = "3f0c2a52-6a0e-4b0f-9a58-0d6b8f3e7c11";
const good = {
  APERTURE_STAGING_URL: "https://aperture-staging.example.app",
  APERTURE_STAGING_DATABASE_URL: "postgresql://u:hunter2@db.example.com/app?sslmode=verify-full",
  APERTURE_STAGING_ID: ID,
};

test("staging settings are explicit, and DATABASE_URL is never used", () => {
  const config = stagingConfiguration({ ...good, DATABASE_URL: "postgresql://real" });
  assert.equal(config.base, "https://aperture-staging.example.app");
  assert(!JSON.stringify(config).includes("real"));
  assert.deepEqual(config.headers, {});
  assert.equal(config.scheduleSecret, null);
  assert.deepEqual(stagingConfiguration({ ...good, APERTURE_STAGING_BYPASS: "b" }).headers, {
    "x-vercel-protection-bypass": "b",
  });
  assert.throws(() => stagingConfiguration({ DATABASE_URL: "postgresql://u:p@h/d" }));
});

test("the live site, plain http and unverified database connections are refused", () => {
  for (const url of [
    "https://aperturesais.grok.me",
    "https://grok.me",
    "http://aperture-staging.example.app",
    "https://aperture-staging.example.app/app",
    "",
  ])
    assert.throws(
      () => stagingConfiguration({ ...good, APERTURE_STAGING_URL: url }),
      /STAGING_URL/,
    );
  for (const url of [
    "postgresql://u:hunter2@db.example.com/app",
    "postgresql://u:hunter2@db.example.com/app?sslmode=no-verify",
    "postgresql://u:hunter2@db.example.com/?sslmode=verify-full",
    "https://u:hunter2@db.example.com/app?sslmode=verify-full",
  ])
    assert.throws(
      () => stagingConfiguration({ ...good, APERTURE_STAGING_DATABASE_URL: url }),
      (error) => /STAGING_DATABASE_URL/.test(error.message) && !error.message.includes("hunter2"),
    );
  assert.throws(() => stagingConfiguration({ ...good, APERTURE_STAGING_ID: "staging" }));
});

test("only an empty or matching database is claimed, and never one with a real person in it", async () => {
  const db = new PGlite();
  const dir = new URL("../migrations/", import.meta.url);
  try {
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
      await db.exec(await readFile(new URL(file, dir), "utf8"));
    const person = (id) =>
      db.query(
        `insert into "user"("id","name","email","emailVerified") values ($1,$1,$1||'@example.test',true)`,
        [id],
      );
    const marker = async () =>
      (
        await db.query(
          "select shobj_description(oid,'pg_database') as m from pg_database where datname=current_database()",
        )
      ).rows[0].m;

    // The stock "postgres" database has a comment of its own, and is refused for it.
    await assert.rejects(claimStagingDatabase(db, ID), /another mark/);
    await db.exec("comment on database postgres is null");

    await person("real");
    await assert.rejects(claimStagingDatabase(db, ID), /did not make/);
    assert.equal(await marker(), null, "a refused database is not marked");
    await db.exec('delete from "user"');

    await person("staging_from_elsewhere");
    await assert.rejects(claimStagingDatabase(db, ID), /no staging mark/);
    await db.exec('delete from "user"');

    await db.exec("comment on database postgres is 'aperture-isolated-recovery:x'");
    await assert.rejects(claimStagingDatabase(db, ID), /another mark/);
    await db.exec("comment on database postgres is null");

    assert.equal(await claimStagingDatabase(db, ID), "new");
    await createStagingAccounts(db);
    assert.equal(await claimStagingDatabase(db, ID), "marked");
    await assert.rejects(claimStagingDatabase(db, ID.replace("3", "4")), /another mark/);

    await person("real-too");
    await assert.rejects(claimStagingDatabase(db, ID), /did not make/);
  } finally {
    await db.close();
  }
});
