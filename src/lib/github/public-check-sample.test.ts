import assert from "node:assert/strict";
import { test } from "node:test";
import { isSampleCheckPull, sampleCheckResult } from "./public-check-sample.ts";
import { parsePullLink } from "./pull-link.ts";

test("only the sample's own link is the sample", () => {
  assert.ok(isSampleCheckPull(parsePullLink("https://github.com/example/harbor-api/pull/12")!));
  assert.ok(isSampleCheckPull(parsePullLink("https://github.com/Example/Harbor-API/pull/12")!));
  assert.ok(!isSampleCheckPull(parsePullLink("https://github.com/example/harbor-api/pull/13")!));
  assert.ok(!isSampleCheckPull(parsePullLink("https://github.com/someone/harbor-api/pull/12")!));
});

test("the sample is red, with an amber row and both files on the map", () => {
  const result = sampleCheckResult(new Date("2026-12-17T10:00:00Z"));
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.verdict, "red");
  assert.equal(result.pull.changedFiles, 2);
  assert.equal(result.checkedAt, "2026-12-17T10:00:00.000Z");
  const files = (result.map ?? []).flatMap((folder) => folder.files);
  const store = files.find((f) => f.path === "src/store.ts");
  const tests = files.find((f) => f.path === "tests/store.test.ts");
  assert.equal(store?.status, "fail");
  assert.equal(store?.line, 3);
  // No links: it is also shown in the browser, about a pull request that is not on GitHub.
  assert.equal(store?.link, undefined);
  assert.match(result.notes.join(" "), /nothing was read from GitHub/);
  assert.equal(tests?.status, "warn");
});
