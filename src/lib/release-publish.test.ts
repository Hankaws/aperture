import assert from "node:assert/strict";
import { test } from "node:test";
import {
  COMPARE_FILE_LIMIT,
  COMPARE_JQ,
  GH_MAX_BUFFER,
  GhRefused,
  ghRead,
  nextRelease,
  planText,
  publishAllPlan,
  publishPlan,
  staleFilesSince,
  type GhRun,
  type PublishFacts,
} from "./release-publish.ts";

const target = "d5f4aac20db6821b78fbc32bfa8c2586ac74c3a5";
const agentCheck = {
  name: "Aperture Agent Check",
  repo: "Hankaws/aperture-agent-check",
  latestTag: "v1.26",
  staleFiles: ["packages/agent-check/src/report.ts", "src/lib/github/change-map.ts"],
  building: false,
};
const bot = {
  ...agentCheck,
  name: "Aperture Bot",
  repo: "Hankaws/aperture-bot",
  latestTag: "v1.40",
};
const fresh: PublishFacts = {
  version: "0.49.1",
  target,
  released: false,
  notesFile: "/tmp/0.49.1.md",
  actions: [agentCheck, bot],
  npm: { version: "1.0.17", tagged: false },
};

test("a new release: publish it, then build what changed, then tag npm, in that order", () => {
  const plan = publishPlan(fresh);
  assert.deepEqual(
    plan.steps.map((s) => s.kind),
    ["release", "build", "build", "npm"],
    "builds start from the release's tag, so it comes first",
  );
  assert.deepEqual(plan.steps[0], {
    kind: "release",
    tag: "v0.49.1",
    target,
    title: "Aperture 0.49.1",
    notesFile: "/tmp/0.49.1.md",
  });
  assert.deepEqual(plan.steps[1], {
    kind: "build",
    name: "Aperture Agent Check",
    repo: "Hankaws/aperture-agent-check",
    release: "v1.27",
    ref: "v0.49.1",
    target,
    why: "2 files it bundles changed since v1.26: packages/agent-check/src/report.ts, src/lib/github/change-map.ts",
  });
  assert.equal(plan.steps[2]!.kind === "build" && plan.steps[2]!.release, "v1.41");
  assert.deepEqual(plan.steps[3], { kind: "npm", tag: "agent-check-v1.0.17", target });
  assert.deepEqual(plan.done, []);
});

test("a site-only release publishes the release and nothing else", () => {
  const plan = publishPlan({
    ...fresh,
    actions: [
      { ...agentCheck, staleFiles: [] },
      { ...bot, staleFiles: [] },
    ],
    npm: { version: "1.0.16", tagged: true },
  });
  assert.deepEqual(
    plan.steps.map((s) => s.kind),
    ["release"],
  );
  assert.deepEqual(plan.done, [
    "Aperture Agent Check: v1.26 already has this release's code.",
    "Aperture Bot: v1.40 already has this release's code.",
    "npm: 1.0.16 is tagged already (agent-check-v1.0.16).",
  ]);
});

test("run again after it stopped halfway: only what is left, and a running build is not started twice", () => {
  const plan = publishPlan({
    ...fresh,
    released: true,
    actions: [{ ...agentCheck, building: true }, bot],
  });
  assert.deepEqual(
    plan.steps.map((s) => s.kind),
    ["build", "npm"],
  );
  assert.equal(plan.steps[0]!.kind === "build" && plan.steps[0]!.name, "Aperture Bot");
  assert.ok(plan.done.includes("Aperture 0.49.1: released already (v0.49.1)."));
  assert.ok(plan.done.includes("Aperture Agent Check: a build is running already; let it finish."));
});

test("an action whose build source is unknown is built, and says why", () => {
  const plan = publishPlan({ ...fresh, actions: [{ ...agentCheck, staleFiles: null }] });
  const build = plan.steps.find((s) => s.kind === "build");
  assert.ok(build && build.kind === "build");
  assert.equal(build.why, "its newest release (v1.26) does not say what it was built from");
});

test("all done: nothing left, and the text says so", () => {
  const plan = publishPlan({
    ...fresh,
    released: true,
    actions: [{ ...agentCheck, staleFiles: [] }],
    npm: { version: "1.0.17", tagged: true },
  });
  assert.equal(plan.steps.length, 0);
  assert.match(
    planText(plan),
    /^Nothing left to publish\.\n\nAlready done:\n- Aperture 0\.49\.1: released already/,
  );
});

test("the plan reads as numbered steps, files beyond three are counted", () => {
  const many = { ...agentCheck, staleFiles: ["a.ts", "b.ts", "c.ts", "d.ts", "e.ts"] };
  const text = planText(publishPlan({ ...fresh, actions: [many] }));
  assert.match(
    text,
    /^This will:\n1\. Publish the GitHub release Aperture 0\.49\.1 \(tag v0\.49\.1 on d5f4aac20\)\./,
  );
  assert.match(
    text,
    /\n2\. Build Aperture Agent Check v1\.27 from v0\.49\.1 \(d5f4aac20\): 5 files it bundles changed since v1\.26: a\.ts, b\.ts, c\.ts and 2 more\./,
  );
  assert.match(
    text,
    /\n3\. Push the tag agent-check-v1\.0\.17 on d5f4aac20, which publishes it to npm\.$/,
  );
});

test("the next action release counts up the minor number", () => {
  assert.equal(nextRelease("v1.26"), "v1.27");
  assert.equal(nextRelease("v1.9"), "v1.10");
  assert.equal(nextRelease("v1.2.3"), "v1.3");
  assert.equal(nextRelease(null), "v1.0");
});

/** gh as node runs it: output past `maxBuffer` is cut off with ENOBUFS and nothing on stderr. */
function fakeGh(answer: (args: string[]) => string): GhRun & { calls: string[][] } {
  const calls: string[][] = [];
  const run = (args: string[], options: { maxBuffer: number }) => {
    calls.push(args);
    const out = answer(args);
    if (Buffer.byteLength(out) > options.maxBuffer)
      throw Object.assign(new Error("spawnSync gh ENOBUFS"), { code: "ENOBUFS", stderr: "" });
    return out;
  };
  return Object.assign(run, { calls });
}

test("a compare over a megabyte is read, as the 0.50.2 one was not", () => {
  // The size of v0.50.1's build to 0.50.2: 73 files with their patches.
  const big = JSON.stringify({
    status: "ahead",
    files: Array.from({ length: 73 }, (_, i) => ({
      filename: `src/${i}.ts`,
      patch: "x".repeat(16_000),
    })),
  });
  assert.ok(Buffer.byteLength(big) > 1024 * 1024);
  assert.ok(GH_MAX_BUFFER >= 16 * Buffer.byteLength(big));
  const gh = fakeGh(() => big);
  const out = ghRead<{ files: unknown[] }>(gh, "repos/a/b/compare/x...y");
  assert.equal(out?.files.length, 73);
});

test("the compare asks gh for only the status and file names", () => {
  const gh = fakeGh(() => '{"status":"ahead","files":[]}');
  ghRead(gh, "repos/a/b/compare/x...y", COMPARE_JQ);
  assert.deepEqual(gh.calls[0], ["api", "repos/a/b/compare/x...y", "--jq", COMPARE_JQ]);
  assert.match(COMPARE_JQ, /status/);
  assert.match(COMPARE_JQ, /filename/);
  assert.doesNotMatch(COMPARE_JQ, /patch/);
});

test("a refused read says why, also when gh printed nothing; a 404 is null", () => {
  const cutOff: GhRun = () => {
    throw Object.assign(new Error("spawnSync gh ENOBUFS"), { code: "ENOBUFS", stderr: "" });
  };
  assert.throws(
    () => ghRead(cutOff, "repos/a/b/compare/x...y"),
    (error: unknown) =>
      error instanceof GhRefused &&
      error.message === "GitHub refused repos/a/b/compare/x...y: spawnSync gh ENOBUFS",
  );
  const forbidden: GhRun = () => {
    throw Object.assign(new Error("Command failed"), {
      stderr: "gh: Resource not accessible by integration (HTTP 403)\n",
    });
  };
  assert.throws(
    () => ghRead(forbidden, "repos/a/b/releases/latest"),
    /GitHub refused repos\/a\/b\/releases\/latest: gh: Resource not accessible by integration \(HTTP 403\)$/,
  );
  const missing: GhRun = () => {
    throw Object.assign(new Error("Command failed"), { stderr: "gh: Not Found (HTTP 404)" });
  };
  assert.equal(ghRead(missing, "repos/a/b/releases/latest"), null);
});

test("what an action bundles that changed: none when behind or the same, null when unknown", async () => {
  let read = 0;
  const inputs = async () => {
    read++;
    return new Set(["src/lib/github/change-map.ts", "packages/agent-check/src/report.ts"]);
  };
  const clean = { files: [], capped: false };
  assert.deepEqual(await staleFilesSince({ status: "identical" }, inputs), clean);
  assert.deepEqual(await staleFilesSince({ status: "behind", files: [] }, inputs), clean);
  assert.deepEqual(await staleFilesSince(null, inputs), { files: null, capped: false });
  // The bundle is only read from the release when something changed.
  assert.equal(read, 0);
  assert.deepEqual(
    await staleFilesSince(
      {
        status: "ahead",
        files: [
          { filename: "CHANGELOG.md" },
          { filename: "src/lib/github/change-map.ts" },
          { filename: "src/routes/index.tsx" },
        ],
      },
      inputs,
    ),
    { files: ["src/lib/github/change-map.ts"], capped: false },
  );
  assert.deepEqual(
    await staleFilesSince({ status: "ahead", files: [{ filename: "README.md" }] }, inputs),
    clean,
  );
  assert.equal(read, 2);
});

test("a compare at GitHub's 300-file limit is marked capped", async () => {
  const many = (n: number) =>
    Array.from({ length: n }, (_, i) => ({ filename: `docs/page-${i}.md` }));
  const inputs = async () => new Set(["src/lib/github/change-map.ts"]);
  assert.deepEqual(
    await staleFilesSince({ status: "ahead", files: many(COMPARE_FILE_LIMIT) }, inputs),
    { files: [], capped: true },
  );
  assert.deepEqual(
    await staleFilesSince({ status: "diverged", files: many(COMPARE_FILE_LIMIT - 1) }, inputs),
    { files: [], capped: false },
  );
});

test("a capped compare with none of its files listed is built to be safe, and says why", () => {
  const capped = { ...agentCheck, staleFiles: [], capped: true };
  const current = { ...bot, staleFiles: [] };
  const plan = publishPlan({ ...fresh, actions: [capped, current] });
  const build = plan.steps.filter((step) => step.kind === "build");
  assert.equal(build.length, 1);
  assert.equal(build[0]!.kind === "build" && build[0]!.name, "Aperture Agent Check");
  assert.match(
    build[0]!.kind === "build" ? build[0]!.why : "",
    /GitHub lists only the first 300 files changed since v1\.26/,
  );
  assert.ok(plan.done.includes("Aperture Bot: v1.40 already has this release's code."));
  // A capped list that names one of its files is stale for that reason, as before.
  const named = publishPlan({
    ...fresh,
    actions: [{ ...agentCheck, staleFiles: ["src/lib/github/change-map.ts"], capped: true }],
  });
  assert.match(
    named.steps.find((step) => step.kind === "build")?.kind === "build"
      ? (named.steps.find((step) => step.kind === "build") as { why: string }).why
      : "",
    /1 file it bundles changed since v1\.26/,
  );
});

test("--all: skipped releases first, not as the latest, then the waiting ones; only the newest builds", () => {
  const newest = publishPlan({ ...fresh, version: "0.54.2", notesFile: "/tmp/0.54.2.md" });
  const plan = publishAllPlan({
    skipped: [{ version: "0.53.0", target: "a".repeat(40), notesFile: "/tmp/0.53.0.md" }],
    older: [{ version: "0.54.1", target: "b".repeat(40), notesFile: "/tmp/0.54.1.md" }],
    newest: { version: "0.54.2", plan: newest },
  });
  assert.deepEqual(
    plan.steps.map((s) =>
      s.kind === "release" ? `${s.tag}${s.latest === false ? " (not latest)" : ""}` : s.kind,
    ),
    ["v0.53.0 (not latest)", "v0.54.1", "v0.54.2", "build", "build", "npm"],
  );
  const text = planText(plan);
  assert.match(
    text,
    /^This will:\n1\. Publish the GitHub release Aperture 0\.53\.0 \(tag v0\.53\.0 on aaaaaaaaa\), not as the latest\.\n2\. Publish the GitHub release Aperture 0\.54\.1 \(tag v0\.54\.1 on bbbbbbbbb\)\.\n/,
  );
  assert.match(
    text,
    /- 0\.53\.0, 0\.54\.1: builds and npm come from 0\.54\.2, which has their code\./,
  );
});

test("--all with only skipped releases left publishes them and builds nothing", () => {
  const plan = publishAllPlan({
    skipped: [{ version: "0.54.0", target: "c".repeat(40), notesFile: "/tmp/0.54.0.md" }],
    older: [],
    newest: null,
  });
  assert.deepEqual(
    plan.steps.map((s) => s.kind),
    ["release"],
  );
  assert.match(planText(plan), /Builds and npm: from the newest release, published already\./);
});

test("--all with one release waiting is that release's plan as it is", () => {
  const newest = publishPlan(fresh);
  assert.deepEqual(
    publishAllPlan({ skipped: [], older: [], newest: { version: "0.49.1", plan: newest } }),
    newest,
  );
});

test("an older release published after a newer one does not become the latest", () => {
  const plan = publishPlan({ ...fresh, version: "0.53.0", newerOut: "0.54.1" });
  const release = plan.steps[0]!;
  assert.equal(release.kind === "release" && release.latest, false);
  assert.match(
    planText(plan),
    /1\. Publish the GitHub release Aperture 0\.53\.0 \(tag v0\.53\.0 on d5f4aac20\), not as the latest \(0\.54\.1 is newer and stays the latest\)\./,
  );
  const newest = publishPlan({ ...fresh, newerOut: null }).steps[0]!;
  assert.ok(newest.kind === "release" && !("latest" in newest));
});
