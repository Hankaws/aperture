import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createLocalJWKSet,
  createRemoteJWKSet,
  customFetch,
  exportJWK,
  generateKeyPair,
  SignJWT,
} from "jose";
import { refuseCaller } from "./caller.ts";

const github = await generateKeyPair("RS256");
const somebody = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(github.publicKey)), kid: "k1" }] });

/** What GitHub says about a nightly run in the repository, as its documentation shows it. */
const RUN = {
  repository_id: "1234567",
  repository_visibility: "private",
  repository: "owner/copies",
  ref: "refs/heads/main",
  event_name: "schedule",
};

const sign = (
  claims: Record<string, unknown> = {},
  { audience = "aperture-backup", issuer = "https://token.actions.githubusercontent.com" } = {},
  key = github.privateKey,
  expires = "5 minutes",
) =>
  new SignJWT({ ...RUN, ...claims })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuedAt()
    .setAudience(audience)
    .setIssuer(issuer)
    .setExpirationTime(expires)
    .sign(key);

const ask = (token: string | null, getKey = keys) =>
  refuseCaller(token && `Bearer ${token}`, "1234567", getKey as typeof keys);

test("the nightly run of the one private repository gets a copy, by schedule or by hand", async () => {
  assert.equal(await ask(await sign()), null);
  assert.equal(await ask(await sign({ event_name: "workflow_dispatch" })), null);
  assert.equal(await ask(await sign({ repository_id: 1234567 })), null);
});

test("nobody else does", async () => {
  const cases: [string, Promise<string>, number, RegExp][] = [
    ["another repository", sign({ repository_id: "7654321" }), 403, /another repository/],
    ["no number", sign({ repository_id: undefined }), 403, /another repository/],
    ["made public", sign({ repository_visibility: "public" }), 403, /not private/],
    ["shared inside a company", sign({ repository_visibility: "internal" }), 403, /not private/],
    ["another branch", sign({ ref: "refs/heads/try" }), 403, /branch main/],
    ["a tag called main", sign({ ref: "refs/tags/main" }), 403, /branch main/],
    ["a pull request", sign({ event_name: "pull_request" }), 403, /by schedule or by hand/],
    ["a push", sign({ event_name: "push" }), 403, /by schedule or by hand/],
    ["for another site", sign({}, { audience: "sts.amazonaws.com" }), 401, /did not make this/],
    ["another issuer", sign({}, { issuer: "https://github.example" }), 401, /did not make this/],
    ["signed by somebody", sign({}, {}, somebody.privateKey), 401, /did not make this/],
    ["run out", sign({}, {}, github.privateKey, "-1 minute"), 401, /did not make this/],
  ];
  for (const [what, token, status, words] of cases) {
    const refused = await ask(await token);
    assert.equal(refused?.status, status, what);
    assert.match(refused!.error, words, what);
  }
  assert.equal((await ask(null))?.status, 401);
  assert.equal((await ask("a.b.c"))?.status, 401);
  const [head, body] = (await sign()).split(".");
  const unsigned = `${Buffer.from('{"alg":"none"}').toString("base64url")}.${body}.`;
  assert.equal((await ask(unsigned))?.status, 401);
  assert.equal((await ask(`${head}.${body}.`))?.status, 401);
});

test("when GitHub's keys cannot be read, the run is told to try again", async () => {
  const answers: [string, () => Promise<Response>][] = [
    ["no connection", () => Promise.reject(new TypeError("fetch failed"))],
    ["too slow", () => Promise.reject(new DOMException("slow", "TimeoutError"))],
    ["an error page", async () => new Response("<html>", { status: 500 })],
    ["no keys in it", async () => Response.json({ message: "Try later" })],
  ];
  for (const [what, answer] of answers) {
    const github = createRemoteJWKSet(new URL("https://keys.example"), { [customFetch]: answer });
    const refused = await ask(await sign(), github as unknown as typeof keys);
    assert.equal(refused?.status, 503, what);
  }
});
