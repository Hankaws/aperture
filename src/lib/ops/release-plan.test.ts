import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  DO_NOT_MERGE_PRS,
  GATES,
  PHASE_7_PRS,
  PHASE_8_STACK,
  checkMergeOrder,
  evaluateReleasePlan,
  formatReleasePlan,
  type GateId,
  type GateRecord,
  type PlannedPr,
} from "./release-plan.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const script = fileURLToPath(new URL("../../../scripts/release-plan-check.ts", import.meta.url));
const lib = fileURLToPath(new URL("./release-plan.ts", import.meta.url));

function runCli(args: string[]) {
  return spawnSync(process.execPath, ["--experimental-strip-types", script, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
  });
}

function allDone(): GateRecord {
  return Object.fromEntries(GATES.map((g) => [g.id, true]));
}

function approvedStack(): PlannedPr[] {
  return PHASE_8_STACK.map((pr) => ({ ...pr, draft: false, approved: true }));
}

const ids = GATES.map((g) => g.id);

test("the checklist names every gate the plan asks for", () => {
  assert.deepEqual(ids, [
    "owner_approval",
    "ci_green",
    "backup_verified",
    "staging_verified",
    "live_advisory_check",
    "rollback_target_recorded",
    "version_chosen",
    "release_notes_reviewed",
  ] satisfies GateId[]);
});

test("with nothing recorded, every gate is missing and the plan is blocked", () => {
  const report = evaluateReleasePlan({ gates: {}, prs: PHASE_8_STACK });
  assert.equal(report.status, "blocked");
  assert.deepEqual(report.missing, ids);
  assert.match(report.execution, /without the owner's approval/);
});

test("each gate that is not done keeps the plan blocked and is named", () => {
  for (const id of ids) {
    const gates = allDone();
    gates[id] = false;
    const report = evaluateReleasePlan({ gates, prs: approvedStack() });
    assert.equal(report.status, "blocked", id);
    assert.deepEqual(report.missing, [id]);
    const gate = GATES.find((g) => g.id === id)!;
    assert.ok(report.nextActions.includes(gate.next), id);
  }
});

test("a gate counts as done only when it is exactly true", () => {
  for (const value of ["true", 1, "yes", null, undefined, {}, []]) {
    const gates = allDone();
    gates.owner_approval = value;
    const report = evaluateReleasePlan({ gates, prs: approvedStack() });
    assert.equal(report.status, "blocked", JSON.stringify(value));
    assert.deepEqual(report.missing, ["owner_approval"]);
  }
});

test("without the owner's approval the plan is blocked even when everything else is done", () => {
  const gates = allDone();
  delete gates.owner_approval;
  const report = evaluateReleasePlan({ gates, prs: approvedStack() });
  assert.equal(report.status, "blocked");
  assert.deepEqual(report.missing, ["owner_approval"]);
});

test("every gate done and an approved stack is ready, and still carries nothing out", () => {
  const report = evaluateReleasePlan({ gates: allDone(), prs: approvedStack() });
  assert.equal(report.status, "ready");
  assert.deepEqual(report.missing, []);
  assert.equal(report.mergeOrder.ok, true);
  assert.match(report.execution, /carries nothing out/);
});

test("the Phase 8 stack as it stands is blocked: every pull request is a draft", () => {
  const result = checkMergeOrder(PHASE_8_STACK);
  assert.equal(result.ok, false);
  assert.deepEqual(
    result.order,
    PHASE_8_STACK.map((pr) => pr.number),
  );
  assert.deepEqual(
    result.problems.filter((p) => p.code === "draft").map((p) => p.prs[0]),
    [700, 701, 703, 704, 705, 706],
  );
});

test("an approved stack in order passes, and the order puts every base first", () => {
  const result = checkMergeOrder(approvedStack());
  assert.equal(result.ok, true);
  assert.deepEqual(result.problems, []);
  assert.deepEqual(result.order, [700, 701, 703, 704, 705, 706]);
});

test("a reversed order is reported, and the suggested order is corrected", () => {
  const result = checkMergeOrder([...approvedStack()].reverse());
  assert.equal(result.ok, false);
  const reversed = result.problems.filter((p) => p.code === "base_after_head");
  assert.equal(reversed.length, 5);
  assert.deepEqual(result.order, [700, 701, 703, 704, 705, 706]);
});

test("one pull request out of place is reported", () => {
  const stack = approvedStack();
  const [a, b, c, d, e] = stack as [PlannedPr, PlannedPr, PlannedPr, PlannedPr, PlannedPr];
  const result = checkMergeOrder([a, b, d, c, e]);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.code === "base_after_head" && p.prs.includes(704)));
});

test("a cycle is reported", () => {
  const prs: PlannedPr[] = [
    { number: 1, title: "a", base: "c", head: "a", draft: false, approved: true },
    { number: 2, title: "b", base: "a", head: "b", draft: false, approved: true },
    { number: 3, title: "c", base: "b", head: "c", draft: false, approved: true },
  ];
  const result = checkMergeOrder(prs);
  assert.equal(result.ok, false);
  const cycle = result.problems.find((p) => p.code === "cycle");
  assert.ok(cycle);
  assert.deepEqual(cycle.prs, [1, 2, 3]);

  const self = checkMergeOrder([
    { number: 4, title: "d", base: "d", head: "d", draft: false, approved: true },
  ]);
  assert.ok(self.problems.some((p) => p.code === "cycle"));
});

test("#290 and any do-not-merge pull request are rejected", () => {
  assert.deepEqual([...DO_NOT_MERGE_PRS], [290]);
  const hold: PlannedPr = {
    number: 290,
    title: "DO NOT MERGE: add GitHub Sponsors funding file",
    base: "main",
    head: "chore/funding-yml",
    draft: false,
    approved: true,
  };
  const result = checkMergeOrder([...approvedStack(), hold]);
  assert.equal(result.ok, false);
  assert.ok(result.problems.some((p) => p.code === "do_not_merge" && p.prs[0] === 290));

  for (const title of ["Do not merge yet", "[DNM] try", "WIP: later", "don't merge"]) {
    const other = checkMergeOrder([
      { number: 900, title, base: "main", head: "x", draft: false, approved: true },
    ]);
    assert.ok(
      other.problems.some((p) => p.code === "do_not_merge"),
      title,
    );
  }
  // #290 stays rejected even if its title were changed.
  const renamed = checkMergeOrder([{ ...hold, title: "Add funding file" }]);
  assert.ok(renamed.problems.some((p) => p.code === "do_not_merge"));
});

test("the Phase 7 Polar stack is kept out of the Phase 8 merge order", () => {
  assert.deepEqual([...PHASE_7_PRS], [688, 691, 697, 698, 699]);
  const result = checkMergeOrder([
    ...approvedStack(),
    {
      number: 688,
      title: "feat(billing): Phase 7.1",
      base: "main",
      head: "feat/phase-7-1-entitlements-polar-foundation",
      draft: false,
      approved: true,
    },
  ]);
  assert.ok(result.problems.some((p) => p.code === "separate_stack" && p.prs[0] === 688));
});

test("draft and unapproved pull requests are blocked, and approval must be exactly true", () => {
  const stack = approvedStack();
  stack[2] = { ...stack[2]!, draft: true };
  stack[3] = { ...stack[3]!, approved: "true" as unknown as boolean };
  const result = checkMergeOrder(stack);
  assert.ok(result.problems.some((p) => p.code === "draft" && p.prs[0] === 703));
  assert.ok(result.problems.some((p) => p.code === "not_approved" && p.prs[0] === 704));
  const report = evaluateReleasePlan({ gates: allDone(), prs: stack });
  assert.equal(report.status, "blocked");
});

test("a pull request listed twice is reported", () => {
  const stack = approvedStack();
  const result = checkMergeOrder([...stack, stack[0]!]);
  assert.ok(result.problems.some((p) => p.code === "duplicate"));
});

test("the text report says blocked and lists what is missing", () => {
  const text = formatReleasePlan(evaluateReleasePlan({ gates: {}, prs: PHASE_8_STACK }));
  assert.match(text, /^Release plan gate: BLOCKED/);
  assert.match(text, /missing Owner approval/);
  assert.match(text, /WRITTEN PLAN ONLY/);
});

test("the script prints the current status as blocked, awaiting the owner, and exits 1", () => {
  const run = runCli([]);
  assert.equal(run.status, 1, run.stdout + run.stderr);
  assert.match(run.stdout, /^Release plan gate: BLOCKED/);
  assert.match(run.stdout, /missing Owner approval/);
  assert.match(run.stdout, /#700 → #701 → #703 → #704 → #705 → #706/);
});

test("the script prints JSON, reads a record, and exits 0 only when ready", () => {
  const json = runCli(["--json"]);
  assert.equal(json.status, 1, json.stderr);
  const report = JSON.parse(json.stdout) as {
    kind: string;
    status: string;
    missing: string[];
    mergeOrder: { order: number[] };
  };
  assert.equal(report.kind, "aperture-release-plan");
  assert.equal(report.status, "blocked");
  assert.deepEqual(report.missing, ids);

  const dir = mkdtempSync(join(tmpdir(), "release-plan-"));
  try {
    const ready = join(dir, "ready.json");
    writeFileSync(ready, JSON.stringify({ gates: allDone(), prs: approvedStack() }));
    const ok = runCli(["--record", ready, "--json"]);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.equal((JSON.parse(ok.stdout) as { status: string }).status, "ready");

    const noOwner = join(dir, "no-owner.json");
    const gates = allDone();
    delete gates.owner_approval;
    writeFileSync(noOwner, JSON.stringify({ gates, prs: approvedStack() }));
    const blocked = runCli(["--record", noOwner, "--json"]);
    assert.equal(blocked.status, 1);
    assert.deepEqual((JSON.parse(blocked.stdout) as { missing: string[] }).missing, [
      "owner_approval",
    ]);

    const bad = join(dir, "bad.json");
    writeFileSync(bad, "{not json");
    assert.equal(runCli(["--record", bad]).status, 2);
    assert.equal(runCli(["--record", join(dir, "missing.json")]).status, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the script exits 2 for bad arguments, shows help with exit 0, and changes nothing", () => {
  const before = spawnSync("git", ["status", "--porcelain"], {
    cwd: root,
    encoding: "utf8",
  }).stdout;
  for (const args of [["--bogus"], ["--record"], ["--record", "--json"]])
    assert.equal(runCli(args).status, 2, args.join(" "));
  const help = runCli(["--help"]);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /^Usage:/);
  const after = spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
  assert.equal(after, before);
});

test("the checker never calls process.exit and has no mutating git, deploy or publish call", () => {
  for (const path of [script, lib]) {
    const source = readFileSync(path, "utf8");
    assert.doesNotMatch(source, /process\.exit\(/, path);
    assert.doesNotMatch(
      source,
      /writeFile|appendFile|rmSync|unlink|execFile|execSync|spawn|fetch\(|https?:\/\/|npm publish|git (push|merge|tag)|vercel|gh pr merge/i,
      path,
    );
  }
  assert.match(readFileSync(script, "utf8"), /process\.exitCode = main\(\)/);
});
