import assert from "node:assert/strict";
import { test } from "node:test";
import { postgresMajor, requireServerMajor, requireToolMajor } from "./postgres-major.mjs";

test("only the tested PostgreSQL majors are accepted, defaulting to 16", () => {
  assert.equal(postgresMajor(), 16);
  assert.equal(postgresMajor("16"), 16);
  assert.equal(postgresMajor("18"), 18);
  for (const invalid of ["17", "18.1", "latest", "postgres:18", " 18", ""])
    assert.throws(() => postgresMajor(invalid), /major must be 16 or 18/);
});

test("source and restore must match the chosen major", async () => {
  const server = (version) => ({
    query: async (sql) => {
      assert.equal(sql, "show server_version_num");
      return { rows: [{ server_version_num: version }] };
    },
  });
  await requireServerMajor(server("160011"), 16, "Source");
  await requireServerMajor(server("180002"), 18, "Source");
  await assert.rejects(
    requireServerMajor(server("180001"), 16, "Source"),
    /Source PostgreSQL major must be 16/,
  );
  await assert.rejects(
    requireServerMajor(server("160009"), 18, "Restore target"),
    /Restore target PostgreSQL major must be 18/,
  );
});

test("both PostgreSQL tools must use the matching major", () => {
  requireToolMajor("pg_dump (PostgreSQL) 18.2 (Debian)", 18, "pg_dump");
  requireToolMajor("pg_restore (PostgreSQL) 16.11", 16, "pg_restore");
  assert.throws(
    () => requireToolMajor("pg_dump (PostgreSQL) 16.11", 18, "pg_dump"),
    /pg_dump PostgreSQL major must be 18/,
  );
  assert.throws(
    () => requireToolMajor("pg_restore (PostgreSQL) 18.2", 16, "pg_restore"),
    /pg_restore PostgreSQL major must be 16/,
  );
});
