/**
 * An empty database in memory, with the tables of the version in this folder: for trying a copy
 * out (scripts/backup.ts) and for the tests. It reads the migrations from the repository, so the
 * site itself cannot use it.
 */
import { readdirSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import type { Query } from "../security/reencrypt.ts";

const FOLDER = new URL("../../../migrations/", import.meta.url);

export const MIGRATIONS: readonly string[] = readdirSync(FOLDER)
  .filter((name) => name.endsWith(".sql"))
  .sort();

export type EmptyDatabase = {
  query: Query;
  /** All of `work` is kept, or nothing when it throws. */
  inTransaction<T>(work: (query: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

export async function emptyDatabase(): Promise<EmptyDatabase> {
  const pg = new PGlite();
  await pg.exec("create table _migrations (name text primary key)");
  for (const name of MIGRATIONS) {
    await pg.exec(readFileSync(new URL(name, FOLDER), "utf8"));
    await pg.query("insert into _migrations values ($1)", [name]);
  }
  const query: Query = async (text, params) =>
    (await pg.query<Record<string, unknown>>(text, params)).rows;
  return {
    query,
    close: () => pg.close(),
    async inTransaction(work) {
      await query("begin isolation level read committed", []);
      try {
        const result = await work(query);
        await query("commit", []);
        return result;
      } catch (error) {
        await query("rollback", []);
        throw error;
      }
    },
  };
}
