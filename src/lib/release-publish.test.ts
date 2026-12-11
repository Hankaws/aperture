import assert from "node:assert/strict";
import { test } from "node:test";
import { nextRelease, planText, publishPlan, type PublishFacts } from "./release-publish.ts";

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
    /\n2\. Build Aperture Agent Check v1\.27 from v0\.49\.1: 5 files it bundles changed since v1\.26: a\.ts, b\.ts, c\.ts and 2 more\./,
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
