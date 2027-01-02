import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "../db.ts";
import { setSharedCount } from "../security/rate-limit.ts";
import { hostedResult, HOSTED_CONTEXT, pullEvent, statusDescription } from "./hosted-check.ts";
import {
  checkNow,
  handleHook,
  leaveGithub,
  listHosted,
  turnOff,
  turnOn,
  type HostedDeps,
} from "./hosted-check.server.ts";

/**
 * The hosted check from GitHub's message to the status and the comment, against a real database
 * and a stand-in for GitHub. Nothing here reaches the network.
 */

const SITE = "https://aperture.test";
const SHA = "a".repeat(40);
const NEXT = "b".repeat(40);
const BASE = "c".repeat(40);
const OTHER_BASE = "d".repeat(40);
const realFetch = globalThis.fetch;
let db: PGlite;
let sql: Sql;

const diffOf = (path: string, lines: string[]) =>
  `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${lines.length} @@\n${lines.map((l) => `+${l}\n`).join("")}`;
const CLEAN = ["export function sum(a: number, b: number): number {", "  return a + b;", "}"];
const BROKEN = ["export function sum(a: number, b: number: number {", "  return a + ;", "}"];

type Call = {
  method: string;
  path: string;
  search: string;
  redirect?: RequestRedirect;
  body: Record<string, any> | null;
};

/** GitHub, as far as the check uses it. */
class FakeGithub {
  calls: Call[] = [];
  heads = [SHA];
  bases = [BASE];
  refs = ["main"];
  defaultBranches = ["main"];
  metadataHold: Promise<void> | null = null;
  diffHold: Promise<void> | null = null;
  repoId = 7;
  repoName = "acme/app";
  private = true;
  metadata: Array<Record<string, unknown>> = [];
  lines = CLEAN;
  path = "src/sum.ts";
  /** Status for reading a file of the project, when not found or not answered. */
  files: Record<string, string | number> = {};
  otherFiles = 404;
  admin = true;
  hooks: Array<{ id: number; config: { url: string; secret?: string } }> = [];
  rulesets: Array<{ id: number; name: string }> = [];
  ruleAnswer = 201;
  hookAnswer = 201;
  statusAnswer = 201;
  comments = new Map<number, string>();
  state = "open";
  hang = false;
  private next = 100;

  install() {
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      assert.equal(url.origin, "https://api.github.com");
      assert.equal(new Headers(init?.headers).get("authorization"), "Bearer gh-token");
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      this.calls.push({
        method,
        path: url.pathname,
        search: url.search,
        redirect: init?.redirect,
        body,
      });
      return this.answer(method, url, body, new Headers(init?.headers).get("accept") ?? "");
    }) as typeof fetch;
  }

  answer(method: string, url: URL, body: any, accept: string): Response | Promise<Response> {
    const json = (status: number, value: unknown) => Response.json(value, { status });
    const gone = () => new Response(null, { status: 204 });
    const path = url.pathname.replace(`/repos/${this.repoName}`, "").replace("/repos/acme/app", "");
    if (path === "")
      return json(200, {
        id: this.repoId,
        full_name: this.repoName,
        private: this.private,
        permissions: { admin: this.admin },
      });
    if (path === "/hooks" && method === "GET") return json(200, this.hooks);
    if (path === "/hooks") {
      if (this.hookAnswer !== 201) return json(this.hookAnswer, { message: "no" });
      const hook = { id: this.next++, config: body.config };
      this.hooks.push(hook);
      return json(201, hook);
    }
    if (path.startsWith("/hooks/")) {
      const id = Number(path.split("/")[2]);
      const hook = this.hooks.find((h) => h.id === id);
      if (!hook) return json(404, {});
      if (method === "GET") return json(200, hook);
      this.hooks = this.hooks.filter((h) => h !== hook);
      return gone();
    }
    if (path === "/rulesets" && method === "GET") return json(200, this.rulesets);
    if (path === "/rulesets") {
      if (this.ruleAnswer !== 201) return json(this.ruleAnswer, { message: "Upgrade" });
      const rule = { id: this.next++, name: body.name };
      this.rulesets.push(rule);
      return json(201, rule);
    }
    if (path.startsWith("/rulesets/")) {
      const id = Number(path.split("/")[2]);
      if (method === "PUT") return json(200, { id });
      this.rulesets = this.rulesets.filter((r) => r.id !== id);
      return gone();
    }
    if (path.startsWith("/statuses/")) return json(this.statusAnswer, {});
    if (/^\/pulls\/\d+$/.test(path)) {
      if (accept.includes("diff")) {
        if (this.diffHold) {
          const release = this.diffHold;
          this.diffHold = null;
          return release.then(() => this.answer(method, url, body, accept));
        }
        return this.hang ? new Promise(() => {}) : new Response(diffOf(this.path, this.lines));
      }
      if (this.metadataHold) {
        const release = this.metadataHold;
        this.metadataHold = null;
        return release.then(() => this.answer(method, url, body, accept));
      }
      const head = this.heads.length > 1 ? this.heads.shift() : this.heads[0];
      const base = this.bases.length > 1 ? this.bases.shift() : this.bases[0];
      const ref = this.refs.length > 1 ? this.refs.shift() : this.refs[0];
      const defaultBranch =
        this.defaultBranches.length > 1 ? this.defaultBranches.shift() : this.defaultBranches[0];
      return json(200, {
        number: Number(path.split("/").at(-1)),
        title: "Add sum",
        body: "",
        state: this.state,
        user: { login: "ann" },
        head: { sha: head },
        base: {
          sha: base,
          ref,
          repo: {
            id: this.repoId,
            full_name: this.repoName,
            private: this.private,
            default_branch: defaultBranch,
          },
        },
        ...this.metadata.shift(),
      });
    }
    if (path.startsWith("/contents/")) {
      const file = decodeURIComponent(path.slice("/contents/".length));
      const held = this.files[file] ?? (file === this.path ? this.lines.join("\n") : undefined);
      if (typeof held === "string")
        return new Response(held, {
          headers: { "content-type": "application/vnd.github.raw+json; charset=utf-8" },
        });
      return json(held ?? this.otherFiles, { message: "x" });
    }
    if (/^\/issues\/\d+\/comments$/.test(path)) {
      const id = this.next++;
      this.comments.set(id, body.body);
      return json(201, { id });
    }
    if (path.startsWith("/issues/comments/")) {
      const id = Number(path.split("/")[3]);
      if (!this.comments.has(id)) return json(404, {});
      this.comments.set(id, body.body);
      return json(200, { id });
    }
    throw new Error(`Not expected: ${method} ${url.href}`);
  }

  statuses() {
    return this.calls
      .filter((c) => c.path.includes("/statuses/"))
      .map((c) => ({ sha: c.path.split("/").at(-1), ...c.body }) as Record<string, any>);
  }
}

let github: FakeGithub;
let deps: HostedDeps;
let users = 0;

async function person(plan: string): Promise<string> {
  const id = `hosted_${plan}_${users++}`;
  await db.query(
    `insert into "user" ("id","name","email","emailVerified") values ($1,'Test',$1 || '@example.test',true)`,
    [id],
  );
  await db.query("insert into user_settings(user_id, plan) values ($1, $2)", [id, plan]);
  return id;
}

before(async () => {
  setSharedCount(null);
  process.env.BETTER_AUTH_SECRET ??= "a-secret-for-the-tests-that-is-long-enough";
  db = new PGlite();
  const dir = new URL("../../../migrations/", import.meta.url);
  for (const file of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort())
    await db.exec(await readFile(new URL(file, dir), "utf8"));
  const run = async (text: string, values: unknown[]) => (await db.query(text, values)).rows;
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) =>
    run(
      strings.reduce((text, part, i) => `${text}$${i}${part}`),
      values,
    );
  sql = Object.assign(tag, {
    query: (t: string, p: unknown[] = []) => run(t, p),
  }) as unknown as Sql;
});
after(() => db.close());
beforeEach(async () => {
  await db.query("delete from hosted_check_repos");
  github = new FakeGithub();
  github.install();
  deps = {
    sql,
    site: SITE,
    token: async () => "gh-token",
    env: { APERTURE_DEPLOYMENT_MODE: "self-hosted" },
    wait: async () => {},
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const message = (over: Record<string, unknown> = {}) => ({
  action: "synchronize",
  number: 3,
  repository: { id: 7, full_name: "acme/app", private: true },
  pull_request: { head: { sha: SHA } },
  ...over,
});

/** Sends GitHub's message to the one webhook there is, and waits for the check. */
async function push(
  payload: unknown = message(),
  change: { secret?: string; event?: string } = {},
) {
  const { url, secret } = github.hooks.at(-1)!.config;
  const body = JSON.stringify(payload);
  const signature = createHmac("sha256", change.secret ?? secret!)
    .update(body)
    .digest("hex");
  const work: Promise<unknown>[] = [];
  const res = await handleHook(
    deps,
    new Request(url, {
      method: "POST",
      body,
      headers: {
        "x-github-event": change.event ?? "pull_request",
        "x-hub-signature-256": `sha256=${signature}`,
      },
    }),
    (p) => work.push(p),
  );
  await Promise.all(work);
  return { status: res.status, started: work.length };
}

async function pushWire(body: Uint8Array<ArrayBuffer>, signed: Uint8Array = body, chunked = false) {
  const { url, secret } = github.hooks.at(-1)!.config;
  const signature = createHmac("sha256", secret!).update(signed).digest("hex");
  const work: Promise<unknown>[] = [];
  const res = await handleHook(
    deps,
    new Request(url, {
      method: "POST",
      body: chunked
        ? new ReadableStream<Uint8Array<ArrayBuffer>>({
            start(controller) {
              // Split inside multibyte text as well as ASCII.
              for (const byte of body) controller.enqueue(Uint8Array.of(byte));
              controller.close();
            },
          })
        : body,
      ...(chunked ? { duplex: "half" } : {}),
      headers: {
        "x-github-event": "pull_request",
        "x-hub-signature-256": `sha256=${signature}`,
      },
    }),
    (p) => work.push(p),
  );
  assert.equal(res.headers.get("Cache-Control"), "no-store");
  await Promise.all(work);
  return { status: res.status, started: work.length };
}

async function on(plan = "hobby", block = false) {
  const user = await person(plan);
  const done = await turnOn(deps, user, { repo: "acme/app", block });
  assert.equal(done.ok, true, JSON.stringify(done));
  return user;
}
const last = () => github.statuses().at(-1)!;

test("hosted mode rejects every stored plan before GitHub is contacted", async () => {
  const hosted = { ...deps, env: { APERTURE_DEPLOYMENT_MODE: "hosted" } };
  for (const plan of ["hobby", "pro", "team"]) {
    const result = await turnOn(hosted, await person(plan), { repo: "acme/app", block: false });
    assert.equal(result.ok, false);
    assert.equal(github.calls.length, 0);
  }
});

test("self-hosting requires a repository admin and a site GitHub can reach", async () => {
  const owner = await person("hobby");
  github.admin = false;
  assert.match(
    JSON.stringify(await turnOn(deps, owner, { repo: "acme/app", block: false })),
    /admin/,
  );
  const local = { ...deps, site: "http://localhost:8080" };
  assert.match(
    JSON.stringify(await turnOn(local, owner, { repo: "acme/app", block: false })),
    /reach/,
  );
  assert.equal((await listHosted(deps, owner)).length, 0);
});

test("the webhook's secret is sealed, and a second turn on adds no second webhook", async () => {
  const user = await on("team", true);
  const [hook] = github.hooks;
  assert.match(hook!.config.url, /^https:\/\/aperture\.test\/api\/github\/hook\?id=[0-9a-f-]{36}$/);
  const { rows } = await db.query<{ hook_secret: string }>("select * from hosted_check_repos");
  assert.ok(!JSON.stringify(rows).includes(hook!.config.secret!));
  const rule = github.calls.find((c) => c.method === "POST" && c.path.endsWith("/rulesets"))!;
  assert.equal(rule.body!.rules[0].parameters.required_status_checks[0].context, HOSTED_CONTEXT);
  await turnOn(deps, user, { repo: "acme/app", block: false });
  assert.equal(github.hooks.length, 1);
  assert.equal(github.rulesets.length, 0);
  assert.equal((await listHosted(deps, user))[0]!.blocks, false);
});

test("a webhook GitHub refuses leaves nothing on; a refused rule leaves the check on", async () => {
  const user = await person("pro");
  github.hookAnswer = 403;
  assert.equal((await turnOn(deps, user, { repo: "acme/app", block: true })).ok, false);
  assert.equal((await listHosted(deps, user)).length, 0);
  github.hookAnswer = 201;
  github.ruleAnswer = 403;
  const done = await turnOn(deps, user, { repo: "acme/app", block: true });
  assert.match(done.ok ? (done.note ?? "") : "", /paid GitHub plan/);
  assert.equal((await listHosted(deps, user))[0]!.blocks, false);
});

test("a webhook nobody knows any more goes, another account's stays", async () => {
  github.hooks.push({ id: 1, config: { url: `${SITE}/api/github/hook?id=gone` } });
  github.hooks.push({ id: 2, config: { url: "https://ci.example/hook" } });
  await on();
  assert.deepEqual(github.hooks.map((h) => h.id).slice(0, 1), [2]);
  const second = await turnOn(deps, await person("pro"), { repo: "acme/app", block: false });
  assert.match(JSON.stringify(second), /Somebody else/);
  assert.equal(github.hooks.length, 2);
});

test("only a message signed with that repository's secret starts a check", async () => {
  await on();
  assert.deepEqual(await push(message(), { secret: "guess" }), { status: 401, started: 0 });
  assert.deepEqual(await push({ zen: "x" }, { event: "ping" }), { status: 200, started: 0 });
  assert.deepEqual(await push(message({ action: "labeled" })), { status: 200, started: 0 });
  const other = message({ repository: { id: 8, full_name: "acme/other", private: true } });
  assert.deepEqual(await push(other), { status: 200, started: 0 });
  assert.equal(github.statuses().length, 0);
  const unknown = await handleHook(
    deps,
    new Request(`${SITE}/api/github/hook?id=${crypto.randomUUID()}`, {
      method: "POST",
      body: "{}",
    }),
    () => assert.fail(),
  );
  assert.equal(unknown.status, 404);
});

test("HMAC covers exact bytes, not BOM-stripped or repaired JSON text", async () => {
  await on();
  const wire = new TextEncoder().encode(JSON.stringify(message({ note: "ไทย — é" })));
  const withBom = Uint8Array.from([0xef, 0xbb, 0xbf, ...wire]);
  assert.deepEqual(await pushWire(withBom, wire), { status: 401, started: 0 });
  const badUtf = Uint8Array.from([0x22, 0xff, 0x22]);
  assert.deepEqual(await pushWire(badUtf), { status: 400, started: 0 });
  assert.deepEqual(await pushWire(new TextEncoder().encode("{")), { status: 400, started: 0 });
  assert.deepEqual(await pushWire(new Uint8Array(5_000_001)), { status: 413, started: 0 });
  assert.equal(github.statuses().length, 0);
  assert.deepEqual(await pushWire(wire, wire, true), { status: 202, started: 1 });
  assert.equal(last().state, "success");
});

test("stale signed repository slug and wrong provider identity cannot post into another repository", async () => {
  const user = await on();
  const { id } = (await listHosted(deps, user))[0]!;
  // A previous name may now be served by a different repository, even when its PR number exists.
  github.repoId = 8;
  assert.deepEqual(await push(), { status: 202, started: 1 });
  assert.equal(github.statuses().length, 0);
  assert.equal(github.comments.size, 0);
  assert.equal((await listHosted(deps, user))[0]!.pulls[0]!.state, "error");
  assert.match((await listHosted(deps, user))[0]!.pulls[0]!.summary, /did not confirm/);
  const work: Promise<unknown>[] = [];
  assert.equal((await checkNow(deps, user, { id, number: 3 }, (p) => work.push(p))).ok, false);
  assert.equal(work.length, 0);
  assert.equal(
    github.calls.filter((c) => c.method !== "GET" && /statuses|comments/.test(c.path)).length,
    0,
  );
});

test("only the provider corroborates current repository name and privacy", async () => {
  const user = await on();
  // A real rename is allowed, and visibility comes from the current API, not a signed old flag.
  github.repoName = "acme/renamed";
  github.private = true;
  const moved = message({ repository: { id: 7, full_name: "acme/renamed", private: false } });
  await push(moved);
  assert.equal(last().state, "success");
  assert.equal(last().target_url, undefined);
  assert.ok(github.calls.some((c) => c.path === `/repos/acme/renamed/statuses/${SHA}`));
  assert.equal((await listHosted(deps, user))[0]!.repo, "acme/renamed");
  const before = github.statuses().length;
  await push(); // Old signed delivery to a redirect or re-used slug cannot restore the old name.
  assert.equal(github.statuses().length, before);
  assert.equal((await listHosted(deps, user))[0]!.repo, "acme/renamed");
  const { rows } = await db.query<{ private: boolean }>("select private from hosted_check_repos");
  assert.equal(rows[0]!.private, true);
});

test("incomplete or inconsistent provider pull metadata never authorizes writes", async () => {
  const user = await on();
  for (const metadata of [
    { number: 4 },
    { head: { sha: "bad" } },
    { base: {} },
    {
      base: {
        sha: BASE,
        ref: "",
        repo: { id: 7, full_name: "acme/app", private: true, default_branch: "main" },
      },
    },
    {
      base: {
        sha: BASE,
        ref: "main",
        repo: { id: 7, full_name: "acme/other", private: true, default_branch: "main" },
      },
    },
    {
      base: {
        sha: BASE,
        ref: "main",
        repo: { id: "7", full_name: "acme/app", private: true, default_branch: "main" },
      },
    },
    {
      base: {
        sha: BASE,
        ref: "main",
        repo: { id: 7, full_name: "acme/app", default_branch: "main" },
      },
    },
    { base: { sha: BASE, ref: "main", repo: { id: 7, full_name: "acme/app", private: true } } },
    {
      base: {
        sha: "bad",
        ref: "main",
        repo: { id: 7, full_name: "acme/app", private: true, default_branch: "main" },
      },
    },
    { state: "unknown" },
  ]) {
    github.metadata = [metadata];
    await push();
    assert.equal((await listHosted(deps, user))[0]!.pulls[0]!.state, "error");
    assert.equal(github.statuses().length, 0);
    assert.equal(github.comments.size, 0);
  }
});

test("a repository identity mismatch after a diff prevents verdict and comment writes", async () => {
  const user = await on();
  github.lines = BROKEN;
  github.metadata = [
    {},
    {
      base: {
        sha: BASE,
        ref: "main",
        repo: { id: 8, full_name: "acme/app", private: true, default_branch: "main" },
      },
    },
  ];
  await push();
  assert.deepEqual(
    github.statuses().map((s) => s.state),
    ["pending"],
  );
  assert.equal(github.comments.size, 0);
  assert.equal((await listHosted(deps, user))[0]!.pulls[0]!.state, "error");
});

test("code that parses is green, says what did not run, and gets no comment", async () => {
  const user = await on();
  assert.deepEqual(await push(), { status: 202, started: 1 });
  assert.deepEqual(
    github.statuses().map((s) => s.state),
    ["pending", "success"],
  );
  assert.equal(last().context, HOSTED_CONTEXT);
  assert.match(last().description, /Not run here: .*Types/);
  assert.equal(last().target_url, undefined, "a private repository has no public page");
  assert.equal(github.comments.size, 0);
  const [repo] = await listHosted(deps, user);
  assert.equal(repo!.pulls[0]!.state, "success");
});

test("broken code is red with one comment, which the next push writes over", async () => {
  await on();
  github.lines = BROKEN;
  await push();
  assert.equal(last().state, "failure");
  assert.equal(github.comments.size, 1);
  assert.match([...github.comments.values()][0]!, /✗/);
  github.lines = CLEAN;
  github.heads = [NEXT];
  await push();
  assert.equal(last().state, "success");
  assert.equal(last().sha, NEXT);
  assert.equal(github.comments.size, 1);
  assert.doesNotMatch([...github.comments.values()][0]!, /✗/);
});

test("an import GitHub did not answer for is an error, one that is not there is red", async () => {
  await on();
  github.lines = ['import { x } from "./other";', "export const y = x;"];
  github.otherFiles = 403;
  await push();
  assert.equal(last().state, "error");
  github.otherFiles = 404;
  await push();
  assert.equal(last().state, "failure");
});

test("a push while the last one is read: the newest is checked, the old one is no pass", async () => {
  await on();
  github.heads = [SHA, NEXT];
  await push();
  assert.deepEqual(
    github.statuses().map((s) => [s.sha, s.state]),
    [
      [SHA, "pending"],
      [SHA, "error"],
      [NEXT, "pending"],
      [NEXT, "success"],
    ],
  );
});

test("a same-head base ref change after the diff is read requires checking the new diff", async () => {
  await on();
  github.refs = ["main", "other"];
  await push();
  assert.deepEqual(
    github.statuses().map((s) => [s.sha, s.state]),
    [
      [SHA, "pending"],
      [SHA, "error"],
      [SHA, "pending"],
      [SHA, "success"],
    ],
  );
  assert.match(github.statuses()[1]!.description, /head or base changed/);
  assert.ok(
    github.calls
      .filter((c) => c.search.startsWith("?ref="))
      .every((c) => c.search === `?ref=${SHA}`),
  );
});

test("a same-head base commit change during file reads is checked again before success", async () => {
  await on();
  github.bases = [BASE, BASE, OTHER_BASE];
  await push();
  assert.deepEqual(
    github.statuses().map((s) => s.state),
    ["pending", "error", "pending", "success"],
  );
  assert.ok(
    github.calls.filter((c) => /\/statuses\//.test(c.path)).every((c) => c.redirect === "error"),
  );
});

test("maintainer policy on the PR base is read at the observed commit rather than the moving ref", async () => {
  await on();
  github.files[".aperture/checks.json"] = JSON.stringify({
    maintainer: { duplicate: false, disclosure: true },
  });
  github.files["CONTRIBUTING.md"] = "Disclose AI use in pull requests.";
  await push();
  const policies = github.calls.filter((c) => c.path.endsWith("/contents/CONTRIBUTING.md"));
  assert.ok(policies.some((c) => c.search === `?ref=${BASE}`));
  assert.ok(policies.every((c) => c.search !== "?ref=main"));
  assert.equal(last().state, "success");
});

test("a default branch change also invalidates policy evidence", async () => {
  await on();
  github.defaultBranches = ["main", "main", "trunk"];
  await push();
  assert.deepEqual(
    github.statuses().map((s) => s.state),
    ["pending", "error", "pending", "success"],
  );
});

test("an unverified timeout writes only a local error, and a late response cannot start a check", async () => {
  const user = await on();
  let release!: () => void;
  github.metadataHold = new Promise<void>((resolve) => {
    release = resolve;
  });
  deps.runMs = 250;
  await push();
  assert.equal(github.statuses().length, 0);
  assert.match((await listHosted(deps, user))[0]!.pulls[0]!.summary, /too long/);
  release();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(github.statuses().length, 0);
  assert.equal(github.comments.size, 0);
});

test("a timeout after verified metadata remains an error even after the old diff returns", async () => {
  const user = await on();
  let release!: () => void;
  github.diffHold = new Promise<void>((resolve) => {
    release = resolve;
  });
  deps.runMs = 250;
  await push();
  assert.deepEqual(
    github.statuses().map((s) => s.state),
    ["pending", "error"],
  );
  release();
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(
    github.statuses().map((s) => s.state),
    ["pending", "error"],
  );
  assert.equal(github.comments.size, 0);
  assert.equal((await listHosted(deps, user))[0]!.pulls[0]!.state, "error");
});

test("a legacy paid row cannot turn a hosted refusal into a pass", async () => {
  await on("pro");
  deps.env = { APERTURE_DEPLOYMENT_MODE: "hosted" };
  const before = github.calls.length;
  await push();
  assert.equal(last().state, "error");
  assert.equal(github.calls.slice(before).filter((c) => c.path.includes("/pulls/")).length, 1);
  assert.equal(
    github.calls.slice(before).some((c) => c.path.includes("/contents/")),
    false,
  );
});

test("a self-hosted check that takes too long is an error, never a pass", async () => {
  await on();
  github.hang = true;
  deps.runMs = 250;
  await push();
  assert.equal(last().state, "error");
  assert.match(last().description, /too long/);
});

test("a status GitHub does not take is said in Settings", async () => {
  const user = await on();
  github.statusAnswer = 403;
  await push();
  const [pull] = (await listHosted(deps, user))[0]!.pulls;
  assert.equal(pull!.state, "error");
  assert.match(pull!.summary, /did not take the result/);
});

test("a public repository's status links to the check", async () => {
  await on();
  github.private = false;
  await push(message({ repository: { id: 7, full_name: "acme/app", private: false } }));
  assert.match(last().target_url, /^https:\/\/aperture\.test\/check\?pr=/);
});

test("check now works for an open pull request of one's own repository only", async () => {
  const user = await on();
  const { id } = (await listHosted(deps, user))[0]!;
  const work: Promise<unknown>[] = [];
  const later = (p: Promise<unknown>) => void work.push(p);
  assert.equal((await checkNow(deps, await person("pro"), { id, number: 3 }, later)).ok, false);
  github.state = "closed";
  assert.equal((await checkNow(deps, user, { id, number: 3 }, later)).ok, false);
  github.state = "open";
  assert.equal((await checkNow(deps, user, { id, number: 3 }, later)).ok, true);
  await Promise.all(work);
  assert.equal(last().state, "success");
});

test("turning it off, or leaving GitHub, takes the rule and the webhook away", async () => {
  const user = await on("pro", true);
  const { id } = (await listHosted(deps, user))[0]!;
  await turnOff(deps, await person("pro"), id);
  assert.equal(github.hooks.length, 1, "another account cannot turn it off");
  assert.deepEqual(await turnOff(deps, user, id), { ok: true });
  assert.equal(github.hooks.length + github.rulesets.length, 0);

  await turnOn(deps, user, { repo: "acme/app", block: true });
  const cleanup = await leaveGithub(deps, user);
  // Preparing departure is read-only. Accounts refused deletion after this
  // preparation must retain their local configuration and remote protections.
  assert.equal((await listHosted(deps, user)).length, 1);
  assert.equal(github.hooks.length, 1);
  assert.equal(github.rulesets.length, 1);
  await cleanup("gh-token");
  assert.equal(github.hooks.length + github.rulesets.length, 0);
  assert.equal((await listHosted(deps, user)).length, 0);

  await turnOn(deps, user, { repo: "acme/app", block: true });
  const [again] = await listHosted(deps, user);
  const left = await turnOff({ ...deps, token: async () => null }, user, again!.id);
  assert.match(left.ok ? (left.note ?? "") : "", /settings\/rules/);
});

test("which messages are new code, and how long a status may be", () => {
  assert.equal(pullEvent("pull_request", message())!.headSha, SHA);
  assert.equal(
    pullEvent("pull_request", message({ action: "edited", changes: { title: {} } })),
    null,
  );
  assert.ok(pullEvent("pull_request", message({ action: "edited", changes: { base: {} } })));
  assert.equal(pullEvent("push", message()), null);
  assert.equal(pullEvent("pull_request", message({ pull_request: { head: { sha: "x" } } })), null);
  assert.equal(Array.from(statusDescription("é".repeat(200))).length, 140);
});

test("changed code that was not read is an error, a picture is not", () => {
  assert.equal(hostedResult([], ["src/big.ts"]).state, "error");
  assert.equal(hostedResult([], ["logo.png"]).state, "success");
});
