import assert from "node:assert/strict";
import { test } from "node:test";
import { mergePull } from "./merge-pull.ts";

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const pull = { repo: "octo/hello", number: 12, title: "Add a page", sha: HEAD };

/** GitHub with one open pull request, whose newest commit is `head`. */
function github(head: string) {
  const asked: { url: string; method: string; body: Record<string, unknown> }[] = [];
  const send = async (url: string, init: { method: string; body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    asked.push({ url, method: init.method, body });
    if (!url.endsWith("/pulls/12/merge")) return { status: 404, body: { message: "Not Found" } };
    if (body.sha !== undefined && body.sha !== head)
      return { status: 409, body: { message: "Head branch was modified." } };
    return { status: 200, body: { sha: "f".repeat(40), merged: true } };
  };
  return { asked, send };
}

test("a pull request is merged at the commit the project is at", async () => {
  const { asked, send } = github(HEAD);
  assert.deepEqual(await mergePull(send, pull), { ok: true, sha: "f".repeat(40) });
  assert.deepEqual(asked, [
    {
      url: "https://api.github.com/repos/octo/hello/pulls/12/merge",
      method: "PUT",
      body: { commit_title: "Add a page", merge_method: "merge", sha: HEAD },
    },
  ]);
});

test("commits that came after it stop the merge, and the person is told", async () => {
  const { asked, send } = github("a".repeat(40));
  const merged = await mergePull(send, pull);
  assert.equal(asked.length, 1);
  assert.ok(!merged.ok);
  assert.match(merged.error, /#12 has commits that are not in your project/);
});

test("a project that names no commit merges as before", async () => {
  const { asked, send } = github("a".repeat(40));
  for (const sha of [undefined, "", "main"])
    assert.equal((await mergePull(send, { ...pull, sha })).ok, true);
  assert.ok(asked.every(({ body }) => !("sha" in body)));
});

test("every other refusal has its words", async () => {
  for (const [status, words] of [
    [404, /gone/],
    [405, /cannot be merged yet/],
    [500, /returned 500/],
  ] as const) {
    const merged = await mergePull(async () => ({ status, body: null }), pull);
    assert.ok(!merged.ok);
    assert.match(merged.error, words);
  }
});
