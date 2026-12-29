import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { olderServerPlugin, readOlderReplies } from "./older-server-plugin.mjs";

const FILE = fileURLToPath(
  new URL(
    "../node_modules/@tanstack/start-client-core/dist/esm/createServerFn.js",
    import.meta.url,
  ),
);

test("in the installed TanStack Start, the page throws only for an error that holds something", () => {
  const { transform } = olderServerPlugin();
  assert.match(FILE, transform.filter.id);
  const { code } = transform.handler(readFileSync(FILE, "utf8"));
  assert.equal(code.split("if (result.error !== undefined) throw").length, 3);
  assert.ok(!code.includes('if ("error" in result) throw'));
});

test("a TanStack Start that tells an error in another way stops the build", () => {
  assert.throws(() => readOlderReplies("if (failed(result)) throw result.error;"), /0 places/);
  assert.throws(() => olderServerPlugin().buildEnd(), /was not found/);
  assert.doesNotThrow(() => olderServerPlugin().buildEnd(new Error("the build's own")));
});
