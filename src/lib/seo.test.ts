import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CANONICAL_PATH, PAGES, type PageKey } from "./page-head.ts";
import { SITE_ORIGIN, SITEMAP_PATHS, canonicalUrl } from "./seo.ts";

const publicFile = (name: string) =>
  readFileSync(new URL(`../../public/${name}`, import.meta.url), "utf8");

test("sitemap.xml lists exactly the public pages, once each", () => {
  const locs = [...publicFile("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, SITEMAP_PATHS.map(canonicalUrl));
  assert.equal(new Set(locs).size, locs.length);
});

test("every canonical page is in the sitemap, and every sitemap page but the home page has a canonical", () => {
  const listed = new Set<string>(SITEMAP_PATHS);
  for (const path of Object.values(CANONICAL_PATH))
    assert.ok(listed.has(path!), `${path} missing from sitemap`);
  for (const path of SITEMAP_PATHS) {
    if (path !== "/")
      assert.ok(Object.values(CANONICAL_PATH).includes(path), `${path} has no canonical`);
  }
});

test("robots.txt allows crawling and points at the sitemap", () => {
  const robots = publicFile("robots.txt");
  assert.match(robots, /^User-agent: \*$/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.doesNotMatch(robots, /^Disallow: \/$/m);
  assert.match(robots, new RegExp(`^Sitemap: ${SITE_ORIGIN}/sitemap\\.xml$`, "m"));
});

/**
 * Pages kept out of the sitemap on purpose, and why. Every other page has a canonical address, so
 * it is listed: a new page has to be one or the other, and cannot be forgotten as /docs was.
 */
const NOT_LISTED: Partial<Record<PageKey, string>> = {
  chat: "a person's own conversations, behind sign-in",
  pay: "checkout, not open",
  login: "the sign-in page",
  settings: "a person's own settings, behind sign-in",
  team: "a company's own team, behind sign-in",
  admin: "internal administration, for Aperture staff only",
  notFound: "the page for an address that does not exist",
};

test("every page is either in the sitemap or kept out of it on purpose", () => {
  for (const key of Object.keys(PAGES) as PageKey[]) {
    const listed = CANONICAL_PATH[key] !== undefined;
    const kept = NOT_LISTED[key] !== undefined;
    assert.ok(
      listed !== kept,
      `${key}: give it a canonical address, or say in NOT_LISTED why it is kept out`,
    );
  }
});
