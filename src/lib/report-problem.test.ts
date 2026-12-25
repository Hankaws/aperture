import assert from "node:assert/strict";
import test from "node:test";
import { NEW_ISSUE, reportUrl } from "./report-problem.ts";

const here = { version: "0.57.0", path: "/app", browser: "Mozilla/5.0 (X11) Chrome/143.0" };

function read(url: string) {
  const { origin, pathname, searchParams } = new URL(url);
  return {
    at: origin + pathname,
    title: searchParams.get("title"),
    body: searchParams.get("body")!,
  };
}

test("an error's report says what broke, where, and in which version and browser", () => {
  const { at, title, body } = read(
    reportUrl({
      ...here,
      error: { message: "l is not a function", place: ["Wn app-1a.js:2:3", "app-1a.js:4:5"] },
    }),
  );
  assert.equal(at, NEW_ISSUE);
  assert.equal(title, "l is not a function");
  assert.match(body, /^Message: l is not a function$/m);
  assert.match(body, /^Where: +Wn app-1a\.js:2:3, app-1a\.js:4:5$/m);
  assert.match(body, /^Page: +\/app$/m);
  assert.match(body, /^Version: 0\.57\.0$/m);
  assert.match(body, /^Browser: Mozilla\/5\.0 \(X11\) Chrome\/143\.0$/m);
  assert.match(body, /Everybody can read this/);
});

test("a report in the person's own words has no title and no error lines", () => {
  const { title, body } = read(reportUrl(here));
  assert.equal(title, null);
  assert.doesNotMatch(body, /Message:|Where:/);
  assert.match(body, /^What did you do, and what happened\?/);
});

test("a key in the message does not reach the report", () => {
  // Put together here, so that no key-like text stands in the file.
  const key = ["sk", "ant", "api03", "x".repeat(40)].join("-");
  const url = reportUrl({ ...here, error: { message: `401 for ${key}`, place: [] } });
  assert.doesNotMatch(decodeURIComponent(url), /api03/);
  assert.match(read(url).body, /401 for \[redacted\]/);
});

test("only the page of the address is kept", () => {
  assert.match(read(reportUrl({ ...here, path: "/bot/some/one" })).body, /^Page: +\/bot$/m);
  assert.match(read(reportUrl({ ...here, path: "/" })).body, /^Page: +\/$/m);
});

test("a long or odd message stays one plain line, and the link short enough for GitHub", () => {
  const message = `first\nline \`\`\` @somebody ${"x".repeat(5000)}`;
  const url = reportUrl({ ...here, error: { message, place: [] } });
  const { title, body } = read(url);
  assert.ok(url.length < 4000);
  assert.ok(title!.length <= 80);
  // The only two fences are the block's own, so "@somebody" stays inside it and calls nobody.
  assert.equal(body.match(/```/g)!.length, 2);
  assert.match(body, /^Message: first line ''' @somebody x+…$/m);
});
