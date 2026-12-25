import assert from "node:assert/strict";
import { test } from "node:test";
import { countOpened, openFiles, openText, sealFiles, sealText } from "./at-rest.ts";

test("text is unreadable at rest and a plain older value still opens", () => {
  assert.equal(sealText(""), "");
  const sealed = sealText("Plan my week");
  assert.equal(sealed.includes("Plan my week"), false);
  assert.equal(openText(sealed), "Plan my week");
  // As short as the end of a key that Settings shows.
  assert.equal(sealText("Shop").includes("Shop"), false);
  assert.equal(openText("already plain"), "already plain");
  assert.equal(openText(""), "");
});

test("a project is sealed as one document, and an older files object still opens", () => {
  const files = { "src/a.ts": "export const n = 1;\n" };
  const stored = JSON.parse(sealFiles(files)) as { _sealed: string };
  assert.equal(typeof stored._sealed, "string");
  assert.equal(stored._sealed.includes("export const"), false);
  assert.deepEqual(openFiles(stored), files);
  assert.deepEqual(openFiles({ "src/old.ts": "plain" }), { "src/old.ts": "plain" });
});

test("a server with another sign-in secret opens nothing that was sealed before", () => {
  const before = process.env.BETTER_AUTH_SECRET;
  try {
    process.env.BETTER_AUTH_SECRET = "the secret the site was published with";
    const stored = [sealText("Shop"), sealText("Blog"), "older, and plain"];
    assert.deepEqual(countOpened(stored), { looked: 2, opened: 2 });
    process.env.BETTER_AUTH_SECRET = "the secret of another publish";
    assert.deepEqual(countOpened(stored), { looked: 2, opened: 0 });
    assert.deepEqual(countOpened([...stored, sealText("New")]), { looked: 3, opened: 1 });
  } finally {
    if (before === undefined) delete process.env.BETTER_AUTH_SECRET;
    else process.env.BETTER_AUTH_SECRET = before;
  }
});
