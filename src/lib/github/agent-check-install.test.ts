import assert from "node:assert/strict";
import test from "node:test";
import { AGENT_CHECK_BRANCH, installAgentCheck } from "./agent-check-install.server.ts";
import { AGENT_CHECK_WORKFLOW_PATH, workflowToCommit } from "./agent-check-workflow.ts";

const input = {
  owner: "Acme",
  repo: "shop",
  branch: "main",
  install: { manager: "npm", locked: true },
} as const;
const ROOT = "https://api.github.com/repos/Acme/shop";
const BASE = "a".repeat(40);
const BASE_TREE = "b".repeat(40);
const BLOB = "c".repeat(40);
const TREE = "d".repeat(40);
const COMMIT = "e".repeat(40);
const EXISTING = "f".repeat(40);
const PKG = "1".repeat(40);
const NEXT = "2".repeat(40);
const FILE = AGENT_CHECK_WORKFLOW_PATH;

type Entry = { method: string; path: string; body: unknown };
type Reply = { status: number; body: unknown };
type Override = (entry: Entry, seen: Entry[]) => Reply | undefined;
const ok = (body: unknown, status = 200): Reply => ({ status, body });
const ref = (name: string, sha: string) => ({
  ref: `refs/heads/${name}`,
  object: { type: "commit", sha },
});
const repo = { full_name: "Acme/shop" };
const pull = (head = COMMIT) => ({
  state: "open",
  number: 7,
  html_url: "https://github.com/Acme/shop/pull/7",
  head: { ref: AGENT_CHECK_BRANCH, sha: head, repo },
  base: { ref: "main", sha: BASE, repo },
});

function fixture(override?: Override) {
  const seen: Entry[] = [];
  const call = async (url: string, init?: { method?: string; body?: string }): Promise<Reply> => {
    assert(url.startsWith(ROOT), url);
    const entry = {
      method: init?.method ?? "GET",
      path: url.slice(ROOT.length),
      body: init?.body ? JSON.parse(init.body) : null,
    };
    seen.push(entry);
    const changed = override?.(entry, seen);
    if (changed) return changed;
    switch (entry.path) {
      case "":
        return ok({ ...repo, default_branch: "main", permissions: { push: true } });
      case "/git/ref/heads/main":
        return ok(ref("main", BASE));
      case `/contents/${FILE}?ref=${BASE}`:
        return ok({}, 404);
      case `/git/commits/${BASE}`:
        return ok({ sha: BASE, tree: { sha: BASE_TREE } });
      case `/git/trees/${BASE_TREE}`:
        return ok({
          sha: BASE_TREE,
          truncated: false,
          tree: [
            { path: "package.json", type: "blob", mode: "100644", sha: PKG, size: 30 },
            { path: "package-lock.json", type: "blob", mode: "100644", sha: "3".repeat(40) },
          ],
        });
      case `/git/blobs/${PKG}`:
        return ok({
          sha: PKG,
          encoding: "base64",
          content: Buffer.from('{"packageManager":"npm@10.0.0"}').toString("base64"),
        });
      case "/git/blobs":
        assert.equal(entry.method, "POST");
        assert.deepEqual(entry.body, {
          content: workflowToCommit(input.install),
          encoding: "utf-8",
        });
        return ok({ sha: BLOB }, 201);
      case "/git/trees":
        assert.deepEqual(entry.body, {
          base_tree: BASE_TREE,
          tree: [{ path: FILE, mode: "100644", type: "blob", sha: BLOB }],
        });
        return ok({ sha: TREE }, 201);
      case "/git/commits":
        assert.deepEqual(entry.body, {
          message: "Check every pull request with Aperture",
          tree: TREE,
          parents: [BASE],
        });
        return ok({ sha: COMMIT }, 201);
      case "/git/refs":
        assert.deepEqual(entry.body, { ref: `refs/heads/${AGENT_CHECK_BRANCH}`, sha: COMMIT });
        return ok(ref(AGENT_CHECK_BRANCH, COMMIT), 201);
      case `/git/ref/heads/${AGENT_CHECK_BRANCH}`:
        return ok(ref(AGENT_CHECK_BRANCH, COMMIT));
      case `/git/commits/${COMMIT}`:
        return ok({ sha: COMMIT, tree: { sha: TREE }, parents: [{ sha: BASE }] });
      case "/pulls":
        return ok(pull(), 201);
      default:
        throw new Error("Unexpected API path: " + entry.path);
    }
  };
  return { seen, run: () => installAgentCheck(input, call) };
}
const writes = (seen: Entry[]) => seen.filter((entry) => entry.method !== "GET");
const noPull = (seen: Entry[]) =>
  assert(!seen.some((entry) => entry.method === "POST" && entry.path === "/pulls"));

test("the installer proposes exactly one workflow change, on the verified default branch", async () => {
  const { seen, run } = fixture();
  assert.deepEqual(await run(), { ok: true, url: "https://github.com/Acme/shop/pull/7", pull: 7 });
  assert.deepEqual(
    writes(seen).map(({ path }) => path),
    ["/git/blobs", "/git/trees", "/git/commits", "/git/refs", "/pulls"],
  );
  assert.equal(seen.filter(({ path }) => path === "/git/ref/heads/main").length, 2);
  assert.equal(
    seen.filter(({ path }) => path === `/git/ref/heads/${AGENT_CHECK_BRANCH}`).length,
    2,
  );
  assert.deepEqual(recordBody(seen.find(({ path }) => path === "/pulls")!.body), {
    head: AGENT_CHECK_BRANCH,
    base: "main",
  });
});
function recordBody(body: unknown) {
  const { head, base } = body as { head: string; base: string };
  return { head, base };
}

test("no push, rejected token, stale default branch, unknown path, or different base package setup write nothing", async () => {
  for (const reply of [
    ok({}, 401),
    ok({ ...repo, default_branch: "main", permissions: { push: false } }),
    ok({ ...repo, default_branch: "develop", permissions: { push: true } }),
  ]) {
    const { seen, run } = fixture((entry) => (entry.path === "" ? reply : undefined));
    assert.equal((await run()).ok, false);
    assert.equal(writes(seen).length, 0);
  }
  for (const status of [403, 429, 500]) {
    const { seen, run } = fixture((entry) =>
      entry.path.startsWith("/contents/") ? ok({}, status) : undefined,
    );
    assert.equal((await run()).ok, false);
    assert.equal(writes(seen).length, 0);
  }
  const mismatch = fixture((entry) =>
    entry.path === `/git/blobs/${PKG}`
      ? ok({
          sha: PKG,
          encoding: "base64",
          content: Buffer.from('{"packageManager":"pnpm@9.0.0"}').toString("base64"),
        })
      : undefined,
  );
  const outcome = await mismatch.run();
  assert(!outcome.ok && /default branch's package setup differs/.test(outcome.error));
  assert.equal(writes(mismatch.seen).length, 0);
});

test("existing workflow file is returned for manual review, never overwritten", async () => {
  const { seen, run } = fixture((entry) =>
    entry.path === `/contents/${FILE}?ref=${BASE}`
      ? ok({ type: "file", path: FILE, html_url: "https://untrusted.invalid" })
      : undefined,
  );
  assert.deepEqual(await run(), {
    ok: true,
    already: true,
    url: `https://github.com/Acme/shop/blob/main/${FILE}`,
  });
  assert.equal(writes(seen).length, 0);
});

test("422 ref collision reuses only the exact single-parent workflow-only commit", async () => {
  for (const bad of [
    { sha: EXISTING, tree: { sha: NEXT }, parents: [{ sha: BASE }] },
    { sha: EXISTING, tree: { sha: TREE }, parents: [{ sha: NEXT }] },
    { sha: EXISTING, tree: { sha: TREE }, parents: [{ sha: BASE }, { sha: NEXT }] },
  ]) {
    const { seen, run } = fixture((entry) => {
      if (entry.path === "/git/refs") return ok({}, 422);
      if (entry.path === `/git/ref/heads/${AGENT_CHECK_BRANCH}`)
        return ok(ref(AGENT_CHECK_BRANCH, EXISTING));
      if (entry.path === `/git/commits/${EXISTING}`) return ok(bad);
    });
    assert.equal((await run()).ok, false);
    noPull(seen);
    assert(writes(seen).every(({ method }) => method === "POST"));
  }
  const existing = fixture((entry) => {
    if (entry.path === "/git/refs") return ok({}, 422);
    if (entry.path === `/git/ref/heads/${AGENT_CHECK_BRANCH}`)
      return ok(ref(AGENT_CHECK_BRANCH, EXISTING));
    if (entry.path === `/git/commits/${EXISTING}`)
      return ok({ sha: EXISTING, tree: { sha: TREE }, parents: [{ sha: BASE }] });
    if (entry.path === "/pulls") return ok({}, 422);
    if (entry.path.startsWith("/pulls?")) {
      const q = new URLSearchParams(entry.path.slice(7));
      assert.equal(q.get("base"), "main");
      assert.equal(q.get("head"), `Acme:${AGENT_CHECK_BRANCH}`);
      return ok([{ ...pull(EXISTING), base: { ...pull().base, ref: "wrong" } }, pull(EXISTING)]);
    }
  });
  assert.deepEqual(await existing.run(), {
    ok: true,
    url: "https://github.com/Acme/shop/pull/7",
    pull: 7,
  });
});

test("moving base or head stops before PR creation; unrelated and wrong-repository PRs are not reported as installed", async () => {
  const renamed = fixture((entry, seen) =>
    entry.path === "" && seen.filter((x) => x.path === "").length > 1
      ? ok({ ...repo, default_branch: "develop", permissions: { push: true } })
      : undefined,
  );
  assert.equal((await renamed.run()).ok, false);
  noPull(renamed.seen);
  for (const branch of ["main", AGENT_CHECK_BRANCH]) {
    const path = `/git/ref/heads/${branch}`;
    const { seen, run } = fixture((entry, seen) =>
      entry.path === path && seen.filter((x) => x.path === path).length > 1
        ? ok(ref(branch, NEXT))
        : undefined,
    );
    assert.equal((await run()).ok, false);
    noPull(seen);
  }
  for (const bad of [
    { ...pull(), head: { ...pull().head, sha: EXISTING } },
    { ...pull(), head: { ...pull().head, repo: { full_name: "other/shop" } } },
    { ...pull(), base: { ...pull().base, ref: "wrong" } },
    { ...pull(), html_url: "https://github.com.evil.example/Acme/shop/pull/7" },
  ]) {
    for (const status of [201, 422]) {
      const { run } = fixture((entry) =>
        entry.path === "/pulls"
          ? ok(status === 201 ? bad : {}, status)
          : entry.path.startsWith("/pulls?")
            ? ok([bad])
            : undefined,
      );
      assert.equal((await run()).ok, false);
    }
  }
});

test("workflow ancestors must be directories and the pinned leaf absent before any writes", async () => {
  const githubTree = "4".repeat(40);
  const workflowsTree = "5".repeat(40);
  const folder = (path: string, sha: string) => ({ path, sha, type: "tree", mode: "040000" });
  const treeReply = (id: string, tree: unknown[], truncated = false) =>
    ok({ sha: id, truncated, tree });
  const regular = [
    { path: "package.json", type: "blob", mode: "100644", sha: PKG, size: 30 },
    { path: "package-lock.json", type: "blob", mode: "100644", sha: "3".repeat(40) },
  ];
  for (const conflicting of [
    { path: ".github", type: "blob", mode: "100644", sha: githubTree },
    { path: ".github", type: "blob", mode: "120000", sha: githubTree },
    { path: ".github", type: "commit", mode: "160000", sha: githubTree },
  ]) {
    const { seen, run } = fixture((entry) =>
      entry.path === `/git/trees/${BASE_TREE}`
        ? treeReply(BASE_TREE, [...regular, conflicting])
        : undefined,
    );
    assert.equal((await run()).ok, false);
    assert.equal(writes(seen).length, 0);
  }
  for (const conflict of ["workflows-blob", "leaf-present", "truncated", "none"]) {
    const { seen, run } = fixture((entry) => {
      if (entry.path === `/git/trees/${BASE_TREE}`)
        return treeReply(BASE_TREE, [...regular, folder(".github", githubTree)]);
      if (entry.path === `/git/trees/${githubTree}`)
        return treeReply(
          githubTree,
          conflict === "workflows-blob"
            ? [{ path: "workflows", type: "blob", mode: "120000", sha: workflowsTree }]
            : [folder("workflows", workflowsTree)],
        );
      if (entry.path === `/git/trees/${workflowsTree}`)
        return treeReply(
          workflowsTree,
          conflict === "leaf-present"
            ? [{ path: "aperture-agent-check.yml", type: "blob", mode: "100644", sha: NEXT }]
            : [],
          conflict === "truncated",
        );
    });
    const result = await run();
    assert.equal(result.ok, conflict === "none");
    if (conflict !== "none") assert.equal(writes(seen).length, 0);
  }
  const irregular = fixture((entry) =>
    entry.path === `/git/trees/${BASE_TREE}`
      ? treeReply(BASE_TREE, [regular[0], { ...regular[1], mode: "120000" }])
      : undefined,
  );
  assert.equal((await irregular.run()).ok, false);
  assert.equal(writes(irregular.seen).length, 0);
});

test("malformed or duplicate pinned tree entries are not treated as absent", async () => {
  for (const entries of [
    [{}],
    [{ path: ".github/workflows", type: "tree", mode: "040000", sha: NEXT }],
    [
      { path: "x", type: "tree", mode: "040000", sha: NEXT },
      { path: "x", type: "tree", mode: "040000", sha: NEXT },
    ],
    [{ path: "x", type: "tree", mode: "100644", sha: NEXT }],
  ]) {
    const { seen, run } = fixture((entry) =>
      entry.path === `/git/trees/${BASE_TREE}`
        ? ok({ sha: BASE_TREE, truncated: false, tree: entries })
        : undefined,
    );
    assert.equal((await run()).ok, false);
    assert.equal(writes(seen).length, 0);
  }
});
