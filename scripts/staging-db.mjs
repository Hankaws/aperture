/**
 * A throwaway schema in the dedicated loopback PostgreSQL test database, with
 * every migration applied. For the staging rehearsals only; it never accepts
 * another host or database name.
 */
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import pg from "pg";

const MIGRATIONS = new URL("../migrations/", import.meta.url);

export function stagingUrl(env = process.env) {
  const url = new URL(env.APERTURE_STAGING_TEST_DATABASE_URL ?? "postgresql://invalid");
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    url.pathname !== "/aperture_staging_test" ||
    url.search ||
    url.hash
  )
    throw new Error("Use a dedicated loopback PostgreSQL database named aperture_staging_test.");
  return url;
}

/** `through` stops at a migration number, to leave the schema as an earlier release had it. */
export async function stagingSchema({ through = "9999" } = {}) {
  const base = stagingUrl();
  const admin = new pg.Client({ connectionString: base.href, statement_timeout: 15_000 });
  await admin.connect();
  const name = `staging_${randomBytes(6).toString("hex")}`;
  await admin.query(`create schema "${name}"`);
  await admin.query(`set search_path to "${name}"`);
  const url = new URL(base);
  url.searchParams.set("options", `-c search_path=${name}`);
  const drop = async () => {
    await admin.query(`drop schema "${name}" cascade`).finally(() => admin.end());
  };
  try {
    await admin.query(
      "create table _migrations(name text primary key, applied_at timestamptz not null default now())",
    );
    for (const file of (await readdir(MIGRATIONS))
      .filter((f) => f.endsWith(".sql") && f.slice(0, 4) <= through)
      .sort()) {
      await admin.query("begin");
      await admin.query(await readFile(new URL(file, MIGRATIONS), "utf8"));
      await admin.query("insert into _migrations(name) values ($1)", [file]);
      await admin.query("commit");
    }
  } catch (error) {
    await admin.query("rollback");
    await drop();
    throw error;
  }
  const rows = async (text, params) => (await admin.query(text, params)).rows;
  return {
    url: url.href,
    rows,
    drop,
    /** An owner on the Team plan with one Autonomous project. Same names, distinct ids. */
    async owner(id, files = { "src/a.ts": "export const a = 1;\n" }) {
      const project = `prj_${id}`;
      await rows(`insert into "user"("id","name","email","emailVerified") values ($1,$1,$2,true)`, [
        id,
        `${id}@example.test`,
      ]);
      await rows("insert into user_settings(user_id,plan) values ($1,'team')", [id]);
      await rows("insert into user_projects(id,user_id,name) values ($1,$2,'Same name')", [
        project,
        id,
      ]);
      await rows("insert into project_workspaces(project_id,user_id,files) values ($1,$2,$3)", [
        project,
        id,
        JSON.stringify(files),
      ]);
      await rows(
        "insert into project_autonomy_policies(user_id,project_id,mode) values ($1,$2,'autonomous')",
        [id, project],
      );
      return project;
    },
    /** Ends other sessions on this schema's connections, as a failover would. */
    async dropConnections(application) {
      return (
        await rows(
          "select pg_terminate_backend(pid) from pg_stat_activity where application_name=$1 and pid<>pg_backend_pid()",
          [application],
        )
      ).length;
    },
  };
}
