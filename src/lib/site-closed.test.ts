import assert from "node:assert/strict";
import test from "node:test";
import { judgeSite } from "./release-verify.ts";
import { SITE_CLOSED, closedAnswer, siteClosed } from "./site-closed.ts";

const ask = (path: string, accept: string | null = "*/*") => ({ path, accept, version: "0.57.0" });

test("the site in the repository is open", () => {
  assert.equal(SITE_CLOSED, false, "docs/live-site.md: true belongs in the host's copy only");
  assert.equal(closedAnswer(ask("/app", "text/html"), false), null);
});

test("closed, every page says so in words, and no data comes with it", async () => {
  for (const path of ["/", "/app", "/settings", "/check"]) {
    const answer = closedAnswer(ask(path, "text/html,application/xhtml+xml"), true)!;
    assert.equal(answer.headers.get("cache-control"), "no-store");
    assert.match(answer.headers.get("content-type")!, /^text\/html/);
    const text = await answer.text();
    assert.match(text, /<h1>Aperture is closed for a repair<\/h1>/);
    // Grok's head tags are added before this (server/middleware/grok-pwa.ts).
    assert.match(text, /<\/head>/);
    assert.doesNotMatch(text, /<script/);
  }
});

test("closed, nothing else runs: API routes, server functions, sign-in", async () => {
  for (const [path, accept] of [
    ["/api/agent", "text/event-stream"],
    ["/api/auth/sign-in/oauth2", "application/json"],
    ["/api/github/callback", "text/html"],
    ["/_serverFn/abc", "application/json"],
    ["/_serverFn/abc", null],
  ] as const) {
    const answer = closedAnswer(ask(path, accept), true)!;
    assert.equal(answer.status, 503, path);
    assert.deepEqual(await answer.json(), { error: "Aperture is closed for a repair." });
  }
});

test("closed, the health report says why, and the site watch reads it", async () => {
  const answer = closedAnswer(ask("/api/health"), true)!;
  assert.equal(answer.status, 503);
  const health = { status: answer.status, body: await answer.json() };
  const [finding] = judgeSite({
    url: "https://x.example",
    health,
    released: null,
    now: Date.now(),
  });
  assert.equal(finding!.level, "fail");
  assert.match(finding!.text, /is not healthy: Aperture is closed for a repair\./);
});

test("closed for a copy that is put back, the site takes that and nothing else", () => {
  assert.equal(closedAnswer(ask("/api/restore"), "restore"), null);
  for (const path of ["/", "/api/restore/", "/api/backup", "/api/health", "/api/auth/get-session"])
    assert.ok(closedAnswer(ask(path), "restore"), path);
  // Closed for a repair, or open: there is no such door.
  assert.equal(closedAnswer(ask("/api/restore"), true)!.status, 503);
});

test("a host with settings of its own closes the site without a new build", () => {
  const before = process.env.APERTURE_CLOSED;
  const read = (setting: string) => {
    process.env.APERTURE_CLOSED = setting;
    return siteClosed();
  };
  try {
    assert.deepEqual(["", "0", "1", "restore"].map(read), [false, false, true, "restore"]);
  } finally {
    if (before === undefined) delete process.env.APERTURE_CLOSED;
    else process.env.APERTURE_CLOSED = before;
  }
});
