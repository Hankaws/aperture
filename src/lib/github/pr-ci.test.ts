import assert from "node:assert/strict";
import { test } from "node:test";
import type { CiCheck, CiState } from "./ci.ts";
import { claimsTestsPass, claimsVsCi, headShaFromPage, prCiLine, prCiUnread } from "./pr-ci.ts";

const check = (name: string, state: CiState): CiCheck => ({
  id: name,
  name,
  state,
  url: null,
  summary: "",
  annotations: [],
  log: "",
});

test("the CI line names failing jobs and never presents them as Aperture's", () => {
  const failed = prCiLine([check("lint-and-test", "failure"), check("Vercel", "failure")]);
  assert.equal(failed.overall, "failure");
  assert.equal(
    failed.line,
    "This PR's CI: 2 failing (lint-and-test, Vercel). Aperture didn't run those.",
  );
  const one = prCiLine([check("lint-and-test", "failure"), check("docs", "success")]);
  assert.equal(one.line, "This PR's CI: 1 failing (lint-and-test). Aperture didn't run those.");
  const pending = prCiLine([check("lint-and-test", "failure"), check("build", "pending")]);
  assert.equal(
    pending.line,
    "This PR's CI: 1 failing (lint-and-test), 1 still running. Aperture didn't run those.",
  );
  const running = prCiLine([check("build", "pending")]);
  assert.equal(running.line, "This PR's CI: still running (build). Aperture didn't run those.");
  const ok = prCiLine([check("lint-and-test", "success")]);
  assert.equal(ok.line, "This PR's CI: passing. Aperture didn't run those checks.");
  const none = prCiLine([]);
  assert.equal(
    none.line,
    "This PR has no CI checks on the head commit. Aperture didn't run tests or types here.",
  );
  // Aperture's own check run is not listed as the pull request's CI.
  assert.equal(
    prCiLine([check("Aperture Agent Check", "failure"), check("lint", "success")]).overall,
    "success",
  );
  assert.match(prCiUnread().line, /couldn't be read from GitHub/);
});

test("a description that claims the tests pass is flagged only when CI is failing", () => {
  assert.equal(claimsTestsPass("All tests passed."), true);
  assert.equal(claimsTestsPass("The tests pass."), true);
  assert.equal(claimsTestsPass("- [x] Tests pass\n- [ ] Docs"), true);
  assert.equal(claimsTestsPass("- [x] I tested this"), true);
  assert.equal(claimsTestsPass("CI is green."), true);
  assert.equal(claimsTestsPass("Please make sure the tests pass before merging."), false);
  assert.equal(claimsTestsPass("We should add tests."), false);
  assert.equal(claimsTestsPass("- [ ] Tests pass"), false);
  assert.equal(claimsTestsPass(""), false);
  const ci = prCiLine([check("lint-and-test", "failure")]);
  const row = claimsVsCi("All tests passed.", ci);
  assert.equal(row?.status, "warn");
  assert.match(
    row?.detail ?? "",
    /says the tests pass, but its own CI is failing \(lint-and-test\)/,
  );
  assert.equal(claimsVsCi("All tests passed.", prCiLine([check("lint", "success")])), null);
  assert.equal(claimsVsCi("Looks good.", ci), null);
  assert.equal(claimsVsCi("All tests passed.", prCiUnread()), null);
});

test("the head SHA is read from the pull request page when it is there", () => {
  const html =
    '{"headRepositoryName":"Tagline","headSha":"02b2d7bb88951aa75c830b52f1e83f6bb88befc7","id":1}';
  assert.equal(headShaFromPage(html), "02b2d7bb88951aa75c830b52f1e83f6bb88befc7");
  assert.equal(headShaFromPage("<html></html>"), null);
});
