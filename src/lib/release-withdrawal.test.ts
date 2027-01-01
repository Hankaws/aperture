import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertEligibleRelease,
  assertEligibleTarget,
  readStrictMetadata,
  releaseMetadata,
  strictTagCommit,
  unexpectedWithdrawals,
  withdrawnTagRefs,
  WITHDRAWN_RELEASES,
} from "./release-withdrawal.ts";
import {
  assertEligiblePlan,
  publishAllPlan,
  publishPlan,
  selectReleaseVersions,
} from "./release-publish.ts";
import { newReleaseUrl, releaseCommit } from "./release-url.ts";
import { judgeApp, report, skippedVersions, waitingVersions } from "./release-verify.ts";

const record = WITHDRAWN_RELEASES[0];
const sha = "a".repeat(40);
const repo = "Hankaws/aperture";

test("withdrawal fixes both historical identity and version without changing releaseCommit", () => {
  assert.equal(record.version, "0.59.0");
  assert.equal(record.target, "1fb154ba449248b0147c0b58791b049f66d49328");
  assert.equal(
    releaseCommit(() => record.target, record.version, "main"),
    record.target,
  );
  assert.throws(() => assertEligibleRelease("0.59.0"), /withdrawn/);
  assert.throws(() => assertEligibleRelease("0.59.0", sha), /withdrawn/);
  assert.throws(() => assertEligibleTarget(record.target), /withdrawn/);
  assert.throws(() => assertEligibleRelease("0.60.0", record.target), /withdrawn/);
  for (const version of ["0.59.0 ", "0.059.0", "0.59.0-preview", "v0.59.0", "../0.59.0"])
    assert.throws(() => assertEligibleRelease(version), /Expected/);
  assert.doesNotThrow(() => assertEligibleRelease("0.60.0", sha));
  assert.throws(
    () => newReleaseUrl({ version: record.version, target: sha, notes: "" }),
    /withdrawn/,
  );
  assert.throws(
    () => newReleaseUrl({ version: "0.60.0", target: record.target, notes: "" }),
    /withdrawn/,
  );
  assert.ok(newReleaseUrl({ version: "0.60.0", target: sha, notes: "" }).url.includes("v0.60.0"));
});

test("default, explicit and batch selection never backfill the withdrawn version", () => {
  const obsolete = { merged: ["0.59.0", "0.58.0"], published: ["v0.58.0"] };
  assert.throws(() => selectReleaseVersions({ ...obsolete, all: false }), /withdrawn/);
  assert.throws(
    () => selectReleaseVersions({ ...obsolete, asked: "0.59.0", all: false }),
    /withdrawn/,
  );
  assert.throws(() => selectReleaseVersions({ ...obsolete, all: true }), /No eligible.*withdrawn/);
  assert.deepEqual(
    selectReleaseVersions({
      merged: ["0.60.0", ...obsolete.merged],
      published: ["v0.60.0", ...obsolete.published],
      all: true,
    }),
    { waiting: [], skipped: [] },
  );
  assert.throws(
    () =>
      selectReleaseVersions({
        ...obsolete,
        published: ["v0.59.0", ...obsolete.published],
        all: true,
      }),
    /Unexpected withdrawn/,
  );
  const future = {
    merged: ["0.61.0", "0.60.0", "0.59.0", "0.58.0", "0.57.0", "0.56.0"],
    published: ["v0.58.0", "v0.56.0"],
  };
  assert.deepEqual(selectReleaseVersions({ ...future, all: true }), {
    waiting: ["0.60.0", "0.61.0"],
    skipped: ["0.57.0"],
  });
  assert.deepEqual(selectReleaseVersions({ ...future, all: false }), {
    waiting: ["0.61.0"],
    skipped: [],
  });
  assert.deepEqual(waitingVersions(future.merged, future.published), ["0.60.0", "0.61.0"]);
  assert.deepEqual(skippedVersions(future.merged, ["v0.61.0", "v0.58.0"]), ["0.60.0"]);
});

test("no plan can contain a withdrawn release, action dispatch or npm tag target", () => {
  const input = {
    version: "0.60.0",
    target: sha,
    notesFile: "/tmp/notes",
    released: false,
    actions: [],
    npm: { version: "1.2.2", tagged: false },
  };
  assert.throws(() => publishPlan({ ...input, version: record.version }), /withdrawn/);
  assert.throws(() => publishPlan({ ...input, target: record.target }), /withdrawn/);
  assert.throws(
    () =>
      publishAllPlan({
        skipped: [{ version: record.version, target: sha, notesFile: "/tmp/notes" }],
        older: [],
        newest: null,
      }),
    /withdrawn/,
  );
  assert.throws(
    () =>
      publishAllPlan({
        skipped: [],
        older: [{ version: "0.60.0", target: record.target, notesFile: "/tmp/notes" }],
        newest: null,
      }),
    /withdrawn/,
  );
  for (const step of [
    { kind: "release", tag: "v0.59.0", target: sha, title: "Aperture", notesFile: "" },
    {
      kind: "build",
      name: "Bot",
      repo: "Hankaws/aperture-bot",
      release: "v1.52",
      ref: "v0.59.0",
      target: sha,
      why: "",
    },
    {
      kind: "build",
      name: "Bot",
      repo: "Hankaws/aperture-bot",
      release: "v1.52",
      ref: "v0.60.0",
      target: record.target,
      why: "",
    },
    { kind: "npm", tag: "agent-check-v1.2.2", target: record.target },
  ] as const) {
    assert.throws(
      () => assertEligiblePlan({ steps: [...publishPlan(input).steps, step], done: [] }),
      /withdrawn/,
    );
  }
});

test("verifier distinguishes withdrawal from ordinary missing releases, and detects all visible unexpected refs", () => {
  const base = {
    version: "0.60.0",
    changelog: ["0.60.0", "0.59.0", "0.58.0"],
    published: ["v0.58.0"],
    versionAtTag: {},
    drafts: [],
    withdrawnRefs: [],
  };
  const text = report(judgeApp(base));
  assert.equal(text.failed, false);
  assert.match(text.text, /v0\.59\.0 was intentionally withdrawn/);
  assert.match(text.text, /0\.60\.0 is merged but not published yet/);
  assert.doesNotMatch(text.text, /publish -- 0\.59\.0|every version before it was published/);
  const skip = report(
    judgeApp({
      ...base,
      version: "0.61.0",
      changelog: ["0.61.0", ...base.changelog],
      published: ["v0.61.0", "v0.58.0"],
    }),
  );
  assert.equal(skip.failed, true);
  assert.match(skip.text, /0\.60\.0 was never published/);
  assert.doesNotMatch(skip.text, /0\.59\.0 was never published/);
  for (const facts of [
    { ...base, withdrawnRefs: ["v0.59.0"] },
    { ...base, withdrawnRefs: ["0.59.0"] },
    { ...base, drafts: ["v0.59.0"] },
    { ...base, published: [...base.published, "v0.59.0"] },
    { ...base, withdrawnRefs: undefined },
    {
      ...base,
      published: ["v0.60.0", ...base.published],
      releaseTargets: { "v0.60.0": record.target },
    },
    { ...base, published: ["v0.60.0", ...base.published], releaseTargets: { "v0.60.0": null } },
    { ...base, versionAtTag: { "v0.58.0": null } },
  ])
    assert.equal(report(judgeApp(facts)).failed, true);
});

test("strict GitHub metadata only treats an explicit HTTP 404 as absent", async () => {
  assert.equal(
    await readStrictMetadata(() => {
      throw { stderr: "gh: Not Found (HTTP 404)" };
    }, "ref"),
    null,
  );
  for (const stderr of [
    "not found",
    "gh: Not Found",
    "HTTP 422",
    "gh: Forbidden (HTTP 403)",
    "HTTP 403; gh: Not Found (HTTP 404)",
  ])
    await assert.rejects(
      readStrictMetadata(() => {
        throw { stderr };
      }, "ref"),
    );
  for (const raw of ["null", "", "{", "undefined"])
    await assert.rejects(readStrictMetadata(() => raw, "ref"));
  assert.deepEqual(await readStrictMetadata(() => "[]", "releases"), []);
});

test("complete release paging sees a draft even when it is not on page one", async () => {
  const entries = Array.from({ length: 100 }, (_, i) => ({ tag_name: `v0.1.${i}`, draft: false }));
  const paths: string[] = [];
  const result = await releaseMetadata(async (path) => {
    paths.push(path);
    return path.endsWith("page=1") ? entries : [{ tag_name: "v0.59.0", draft: true }];
  }, repo);
  assert.equal(result.length, 101);
  assert.deepEqual(paths, [
    `repos/${repo}/releases?per_page=100&page=1`,
    `repos/${repo}/releases?per_page=100&page=2`,
  ]);
  assert.deepEqual(
    unexpectedWithdrawals(
      result.map((r) => r.tag_name),
      [],
    ),
    ["v0.59.0"],
  );
  for (const value of [null, {}, [{ tag_name: "v0.60.0" }], [{ tag_name: 59, draft: false }]])
    await assert.rejects(releaseMetadata(async () => value, repo));
  await assert.rejects(releaseMetadata(async (p) => (p.endsWith("page=1") ? entries : null), repo));
  await assert.rejects(
    releaseMetadata(async (p) => (p.endsWith("page=1") ? entries : [entries[0]]), repo),
    /duplicate/,
  );
});

test("raw withdrawn refs are checked directly, even dangling annotations, and malformed replies fail closed", async () => {
  const paths: string[] = [];
  assert.deepEqual(
    await withdrawnTagRefs(async (path) => {
      paths.push(path);
      return path.endsWith("/v0.59.0")
        ? { ref: "refs/tags/v0.59.0", object: { sha, type: "tag" } }
        : null;
    }, repo),
    ["v0.59.0"],
  );
  assert.deepEqual(paths, [
    `repos/${repo}/git/ref/tags/v0.59.0`,
    `repos/${repo}/git/ref/tags/0.59.0`,
  ]);
  for (const value of [
    {},
    [],
    { ref: "refs/tags/v0.59.0", object: {} },
    { ref: "refs/tags/other", object: { sha, type: "commit" } },
  ])
    await assert.rejects(withdrawnTagRefs(async () => value, repo));
});

test("eligible existing tags must resolve to a commit, not be mistaken for absence", async () => {
  const refPath = `repos/${repo}/git/ref/tags/v0.60.0`;
  assert.equal(await strictTagCommit(async () => null, repo, "v0.60.0"), null);
  assert.equal(
    await strictTagCommit(
      async () => ({ ref: "refs/tags/v0.60.0", object: { sha, type: "commit" } }),
      repo,
      "v0.60.0",
    ),
    sha,
  );
  const annotation = "b".repeat(40);
  const tag = { ref: "refs/tags/v0.60.0", object: { sha: annotation, type: "tag" } };
  assert.equal(
    await strictTagCommit(
      async (path) =>
        path === refPath ? tag : { sha: annotation, object: { sha, type: "commit" } },
      repo,
      "v0.60.0",
    ),
    sha,
  );
  await assert.rejects(
    strictTagCommit(async (path) => (path === refPath ? tag : null), repo, "v0.60.0"),
  );
  await assert.rejects(
    strictTagCommit(
      async () => ({ ref: "refs/tags/v0.60.0", object: { sha, type: "blob" } }),
      repo,
      "v0.60.0",
    ),
  );
});

test("actual explicit withdrawn CLI entrypoints refuse before remote access, even --yes", () => {
  for (const [script, args] of [
    ["release-publish.ts", ["0.59.0", "--dry-run"]],
    ["release-publish.ts", ["v0.59.0", "--yes"]],
    ["release-url.ts", ["0.59.0"]],
    ["release-notes.ts", ["0.59.0"]],
  ] as const) {
    const path = fileURLToPath(new URL(`../../scripts/${script}`, import.meta.url));
    const result = spawnSync(process.execPath, ["--experimental-strip-types", path, ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: "" },
      timeout: 20_000,
    });
    assert.notEqual(result.status, 0, `${script} unexpectedly succeeded`);
    assert.match(result.stderr, /withdrawn/i);
    assert.doesNotMatch(result.stdout, /releases\/new|This will:|Push the tag/);
  }
});
