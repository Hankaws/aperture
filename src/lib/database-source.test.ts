import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { databaseSource } from "./database-source.ts";

const local = { url: undefined, published: false, builtWithDatabase: false };

test("the embedded database serves a preview, a local run and a trial", () => {
  assert.equal(databaseSource(local), "pglite");
});

test("a site that names its database uses it, wherever it runs", () => {
  const url = "postgresql://db.example/app";
  for (const site of [local, { ...local, published: true, builtWithDatabase: true }])
    assert.equal(databaseSource({ ...site, url }), "neon");
});

test("a site started without the database it had never falls back to an empty one", () => {
  assert.equal(databaseSource({ ...local, published: true }), "missing");
  assert.equal(databaseSource({ ...local, builtWithDatabase: true }), "missing");
});

test("the build says whether it was given a database", () => {
  // Without this line a site whose host forgets the address at run time would serve the empty one.
  const config = readFileSync(new URL("../../vite.config.ts", import.meta.url), "utf8");
  assert.match(
    config,
    /__BUILT_WITH_DATABASE__: JSON\.stringify\(Boolean\(process\.env\.DATABASE_URL\?\.trim\(\)\)\)/,
  );
});
