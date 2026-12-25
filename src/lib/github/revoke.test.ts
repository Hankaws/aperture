import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { afterEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { endToken, swapToken, tokenLeft } from "./revoke.server.ts";

const APP = { clientId: "Iv1.fixture", clientSecret: "fixture" };
const real = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = real;
});

/** GitHub, answering every call with this status, or out of reach. */
function github(status: number | null) {
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (status === null) throw new TypeError("fetch failed");
    return new Response(null, { status });
  };
  return calls;
}

test("a token from GitHub's approval screen is ended there, by the app it was made for", async () => {
  for (const token of ["gho_fixture", "ghu_fixture"]) {
    const calls = github(204);
    assert.equal(await endToken(token, APP), true);
    assert.equal(calls.length, 1);
    const [{ url, init }] = calls as [(typeof calls)[0]];
    assert.equal(url, "https://api.github.com/applications/Iv1.fixture/token");
    assert.equal(init.method, "DELETE");
    assert.equal(init.redirect, "manual");
    assert.deepEqual(JSON.parse(String(init.body)), { access_token: token });
    const signedAs = new Headers(init.headers).get("authorization")!.replace("Basic ", "");
    assert.equal(Buffer.from(signedAs, "base64").toString(), "Iv1.fixture:fixture");
  }
});

test("GitHub is not asked to end a token that this site's app cannot", async () => {
  const calls = github(204);
  for (const token of ["ghp_fixture", "github_pat_fixture", "a".repeat(40)])
    assert.equal(await endToken(token, APP), false);
  // No app on this site: a pasted token is the only kind there is.
  assert.equal(await endToken("gho_fixture", null), false);
  assert.equal(calls.length, 0);
});

test("a token counts as ended only when GitHub says so", async () => {
  // Another app's, such as the one `gh auth token` prints; a wrong secret; GitHub out of reach.
  for (const status of [404, 401, 302, 500, null]) {
    github(status);
    assert.equal(await endToken("gho_fixture", APP), false, String(status));
  }
});

test("what is left to end is named by its page on GitHub, and nothing is when GitHub refuses it", async () => {
  const kinds = [
    ["gho_fixture", "app"],
    ["ghp_fixture", "classic"],
    ["a".repeat(40), "classic"],
    ["github_pat_fixture", "fine-grained"],
  ] as const;
  for (const [token, left] of kinds) {
    const calls = github(200);
    assert.equal(await tokenLeft(token), left);
    assert.equal(calls[0]!.url, "https://api.github.com/user");
    assert.equal(new Headers(calls[0]!.init.headers).get("authorization"), `Bearer ${token}`);
    // Without a clear answer it may still work.
    for (const status of [403, 500, null]) {
      github(status);
      assert.equal(await tokenLeft(token), left, String(status));
    }
    github(401);
    assert.equal(await tokenLeft(token), null);
  }
});

test("a token that is replaced or taken off is handed back, once, and nobody else's is touched", async () => {
  const db = new PGlite();
  const sql = {
    query: async <T>(text: string, params?: unknown[]) => (await db.query<T>(text, params)).rows,
  };
  try {
    const dir = new URL("../../../migrations/", import.meta.url);
    for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
      await db.exec(await readFile(new URL(file, dir), "utf8"));
    await db.exec(`insert into user_settings (user_id, github_token, github_login)
      values ('ann', null, null), ('bo', 'sealed-bo', 'bo')`);
    const saved = async () =>
      (
        await db.query(
          "select user_id, github_token, github_login from user_settings order by user_id",
        )
      ).rows.map((row) => Object.values(row as object));

    assert.equal(await swapToken(sql, "ann", "sealed-1", "ann"), null);
    assert.equal(await swapToken(sql, "ann", "sealed-2", "ann-too"), "sealed-1");
    assert.deepEqual(await saved(), [
      ["ann", "sealed-2", "ann-too"],
      ["bo", "sealed-bo", "bo"],
    ]);
    assert.equal(await swapToken(sql, "ann", null, null), "sealed-2");
    assert.equal(await swapToken(sql, "ann", null, null), null);
    // An account without settings has no token to take off, and gets no row for it.
    assert.equal(await swapToken(sql, "cy", null, null), null);
    assert.deepEqual(await saved(), [
      ["ann", null, null],
      ["bo", "sealed-bo", "bo"],
    ]);
  } finally {
    await db.close();
  }
});
