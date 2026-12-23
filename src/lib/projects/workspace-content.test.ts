import assert from "node:assert/strict";
import test from "node:test";
import { sealFiles } from "../security/at-rest.ts";
import { readSavedFiles } from "./workspace-content.ts";

test("an unreadable encrypted project never masquerades as an empty saved copy", () => {
  assert.throws(
    () => readSavedFiles("project", { _sealed: "aperture.v2:wrong:broken" }),
    /could not be read/,
  );
  assert.throws(() => readSavedFiles("", { a: "file" }), /could not be read/);
  assert.throws(() => readSavedFiles("project", { a: 1 }), /could not be read/);
  assert.deepEqual(readSavedFiles("empty", JSON.parse(sealFiles({}))), {});
  assert.deepEqual(
    readSavedFiles("project", JSON.parse(sealFiles({ "src.ts": "ok", ".env": "secret" }))),
    { "src.ts": "ok" },
  );
});
