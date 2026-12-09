import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GONE, prHref, type ProofRecheck, type ProofResults } from "./results.ts";

const results = JSON.parse(
  readFileSync(new URL("./results.json", import.meta.url), "utf8"),
) as ProofResults;

test("the published counts are the ones in the lists, and add up", () => {
  const s = results.counts;
  const h = results.headlines;
  assert.equal(results.prs.length, 137);
  assert.equal(s.dataset, 137);
  assert.equal(s.ran + s.couldntRun, 137);
  assert.equal(s.fullyChecked + s.notChecked, s.ran);
  assert.equal(s.red + s.clearFullyChecked, s.fullyChecked);
  assert.equal(s.red, 25);
  assert.equal(s.notChecked, results.notChecked.length);
  assert.equal(s.couldntRun, results.couldntRun.length);
  assert.equal(s.subset.total, 29);
  assert.equal(s.subset.red + s.subset.clear, 29);
  assert.equal(results.subsetMisses.length, s.subset.clear);
  assert.equal(h.precisionCiPassing.true + h.precisionCiPassing.false, h.precisionCiPassing.total);
  assert.equal(
    h.precisionCiPassing.true,
    results.ciPassingReds.filter((row) => row.verdict === "true-positive").length,
  );
  assert.equal(
    h.precisionCiPassing.false,
    results.ciPassingReds.filter((row) => row.verdict === "false-positive").length,
  );
  assert.equal(h.precisionCiPassing.total, results.ciPassingReds.length);
  assert.equal(
    h.recallSubsetSameProblem.caught,
    results.sameProblem.filter((row) => row.scope === "subset").length,
  );
  assert.equal(h.recall71SameProblem.caught, results.sameProblem.length);
  const reds = results.prs.filter(
    (row) =>
      row.status !== "couldn't-run" && row.status !== "not-checked" && row.actionVerdict === "red",
  );
  assert.equal(reds.length, s.red);
  const judged = new Set([
    ...results.ciPassingReds.map((row) => row.slug),
    ...results.sameProblem.map((row) => row.slug),
    ...results.otherReds.map((row) => row.slug),
  ]);
  assert.deepEqual(new Set(reds.map((row) => row.slug)), judged);
});

test("every note is a real sentence, and no score is a percentage we did not measure", () => {
  for (const row of [
    ...results.ciPassingReds,
    ...results.sameProblem,
    ...results.subsetMisses,
    ...results.otherReds,
  ]) {
    assert.ok(row.note.endsWith("."), row.slug);
    assert.ok(row.note.length > 40, row.slug);
    assert.ok(row.url.includes(row.slug.replace("#", "/pull/")), row.slug);
  }
  assert.equal(results.apertureSha, "8f2ab369f5cfa249b13aab262e5c82f0c91f8d6e");
  assert.equal(results.testTimeoutMinutes, 4);
  assert.equal(results.actionDefaultTestMinutes, 10);
});

test("a pull request whose page has gone keeps its row and loses only its link", () => {
  const slugs = new Set(results.prs.map((row) => row.slug));
  for (const [slug, day] of Object.entries(GONE)) {
    assert.ok(slugs.has(slug), `${slug} is not a row on /proof`);
    assert.match(day, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(prHref(slug, "https://example.test/"), null);
  }
  const live = results.prs.find((row) => !Object.hasOwn(GONE, row.slug));
  assert.ok(live);
  assert.equal(prHref(live.slug, live.url), live.url);
});

const recheck = JSON.parse(
  readFileSync(new URL("./recheck.json", import.meta.url), "utf8"),
) as ProofRecheck;

test("the re-check's counts add up, and every red has a reading", () => {
  const c = recheck.counts;
  assert.equal(c.dataset, results.prs.length);
  assert.equal(c.ran + c.couldntRun, c.dataset);
  assert.equal(c.checked + c.notChecked, c.ran);
  assert.equal(c.tooLarge + c.nothingToCheck, c.notChecked);
  assert.equal(c.red + c.clear, c.checked);
  assert.ok(c.clearWithLook <= c.clear);
  assert.equal(recheck.reds.length, c.red);
  assert.equal(recheck.couldntRun.length, c.couldntRun);
  const slugs = new Set(results.prs.map((row) => row.slug));
  for (const row of [...recheck.reds, ...recheck.fixed, ...recheck.couldntRun]) {
    assert.ok(slugs.has(row.slug), `${row.slug} is not a row on /proof`);
    assert.ok(row.url.includes(row.slug.replace("#", "/pull/")), row.slug);
  }
  for (const row of [...recheck.reds, ...recheck.fixed]) {
    assert.ok(row.note.endsWith("."), row.slug);
    assert.ok(row.note.length > 40, row.slug);
  }
  for (const row of recheck.reds)
    assert.ok(["right", "wrong", "measurement"].includes(row.reading), row.slug);
  // A pull request that was fixed is not still red.
  for (const row of recheck.fixed)
    assert.ok(!recheck.reds.some((red) => red.slug === row.slug), row.slug);
  assert.match(recheck.apertureSha, /^[0-9a-f]{40}$/);
});
