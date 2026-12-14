import assert from "node:assert/strict";
import { test } from "node:test";
import {
  authorizeUrl,
  cookieFrom,
  GITHUB_OAUTH_SCOPES,
  outcomeMessage,
  readStateCookie,
  safeNext,
  signInPath,
  stateCookieHeader,
  stateCookieValue,
  stateMatches,
  withOutcome,
} from "./oauth.ts";

const STATE = "a".repeat(32) + "0123456789abcdef".repeat(2);

test("the approval link asks GitHub for this app, these scopes, and comes back with the state", () => {
  const url = new URL(
    authorizeUrl({
      clientId: "Iv1.abc",
      redirectUri: "https://ap.example/api/github/callback",
      state: STATE,
    }),
  );
  assert.equal(url.origin + url.pathname, "https://github.com/login/oauth/authorize");
  assert.equal(url.searchParams.get("client_id"), "Iv1.abc");
  assert.equal(url.searchParams.get("redirect_uri"), "https://ap.example/api/github/callback");
  assert.equal(url.searchParams.get("scope"), GITHUB_OAUTH_SCOPES);
  assert.equal(url.searchParams.get("state"), STATE);
});

test("only a path on this site is a place to come back to", () => {
  assert.equal(safeNext("/app?x=1#y"), "/app?x=1#y");
  assert.equal(safeNext("/bot"), "/bot");
  for (const bad of [
    null,
    undefined,
    "",
    "https://evil.example/",
    "//evil.example/x",
    "/\\evil.example",
    "javascript:alert(1)",
    "bot",
    "/ spaced",
    `/${"x".repeat(400)}`,
  ])
    assert.equal(safeNext(bad), "/bot", String(bad));
});

test("the outcome joins the return path's own query", () => {
  assert.equal(withOutcome("/app", "connected"), "/app?github=connected");
  assert.equal(withOutcome("/bot?tab=team", "denied"), "/bot?tab=team&github=denied");
  assert.equal(withOutcome("/app?github=failed", "connected"), "/app?github=connected");
  assert.equal(withOutcome("https://evil.example", "failed"), "/bot?github=failed");
});

test("the state cookie carries the state and the return path, and refuses anything else", () => {
  const value = stateCookieValue(STATE, "/app?open=github");
  assert.deepEqual(readStateCookie(value), { state: STATE, next: "/app?open=github" });
  assert.deepEqual(readStateCookie(stateCookieValue(STATE, "https://evil.example")), {
    state: STATE,
    next: "/bot",
  });
  for (const bad of [
    null,
    "",
    "nodot",
    ".%2Fbot",
    "short.%2Fbot",
    `${STATE.toUpperCase()}.%2Fbot`,
    `${STATE}.%E0%A4%A`,
  ])
    assert.equal(readStateCookie(bad), null, String(bad));
});

test("a cookie is read by its exact name from the header", () => {
  const header = `theme=dark; aperture_github_oauth=${STATE}.%2Fbot; other_aperture_github_oauth=nope`;
  assert.equal(cookieFrom(header, "aperture_github_oauth"), `${STATE}.%2Fbot`);
  assert.equal(cookieFrom(header, "missing"), null);
  assert.equal(cookieFrom(null, "theme"), null);
});

test("the state must match exactly", () => {
  assert.equal(stateMatches(STATE, STATE), true);
  assert.equal(stateMatches(STATE, `${STATE.slice(0, -1)}b`), false);
  assert.equal(stateMatches(STATE, STATE.slice(1)), false);
  assert.equal(stateMatches(STATE, null), false);
});

test("the cookie is HttpOnly, Lax, scoped to the GitHub routes, and Secure on https", () => {
  const set = stateCookieHeader("v", 600, true);
  for (const part of [
    "aperture_github_oauth=v",
    "Path=/api/github",
    "Max-Age=600",
    "HttpOnly",
    "SameSite=Lax",
    "Secure",
  ])
    assert.ok(set.split("; ").includes(part), part);
  assert.ok(!stateCookieHeader("", 0, false).includes("Secure"));
  assert.ok(stateCookieHeader("", 0, false).includes("Max-Age=0"));
});

test("each outcome has words for the page, and anything else has none", () => {
  assert.equal(outcomeMessage("connected")?.ok, true);
  for (const outcome of ["denied", "failed", "unavailable"])
    assert.equal(outcomeMessage(outcome)?.ok, false);
  assert.equal(outcomeMessage("whatever"), null);
  assert.equal(outcomeMessage(null), null);
});

test("signing in first comes back to the page that asked, and /check to the pull request it was on", () => {
  assert.equal(
    signInPath("/check?pr=octo%2Fhello%2F12"),
    "/login?next=%2Fcheck&pr=octo%2Fhello%2F12",
  );
  assert.equal(signInPath("/check"), "/login?next=%2Fcheck");
  assert.equal(signInPath("/settings?tab=models"), "/login?next=%2Fsettings");
  // A page sign-in does not return to, or somewhere else entirely: the Bot.
  assert.equal(signInPath("/benchmark"), "/login?next=%2Fbot");
  assert.equal(signInPath("https://evil.example/check?pr=a%2Fb%2F1"), "/login?next=%2Fbot");
  // Only /check carries a pull request on.
  assert.equal(signInPath("/bot?pr=a%2Fb%2F1"), "/login?next=%2Fbot");
});
