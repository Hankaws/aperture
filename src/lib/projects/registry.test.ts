import assert from "node:assert/strict";
import test from "node:test";
import { cleanProjectName } from "./registry.ts";
import { effectiveProjectAutonomy } from "./api.ts";

test("project names are normalized and bounded", () => {
  assert.equal(cleanProjectName("  Aperture   "), "Aperture");
  assert.equal(cleanProjectName("A\u0000perture"), "Aperture");
  assert.equal(cleanProjectName("Ａｐｅｒｔｕｒｅ"), "Aperture");
  assert.equal(cleanProjectName("   "), null);
  assert.equal(cleanProjectName("x".repeat(100))?.length, 80);
});

test("project autonomy overrides inherit the account default", () => {
  assert.equal(effectiveProjectAutonomy("autonomous", "manual"), "autonomous");
  assert.equal(effectiveProjectAutonomy(null, "manual"), "manual");
  assert.equal(effectiveProjectAutonomy(undefined, "unknown"), "supervised");
});
