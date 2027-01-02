import assert from "node:assert/strict";
import { test } from "node:test";
import { collectSourceTestEvidence } from "./source-test-reporter.mjs";
const file = "/synthetic/root/src/example.test.ts",
  src = { sourcePath: "src/example.test.ts", sourceBlob: "a".repeat(40) };
const context = {
  checkout: {
    commit: "b".repeat(40),
    tree: "c".repeat(40),
    parents: ["d".repeat(40)],
    platform: "linux",
    node: "22.24.0",
    ci: null,
  },
  sourceFor: (f) => (f === file ? src : null),
};
const start = (name, nesting, line, column = 1, f = file) => ({
  type: "test:start",
  data: { name, nesting, line, column, file: f },
});
const end = (name, nesting, line, column = 1, extra = {}, f = file) => ({
  type: extra.error ? "test:fail" : "test:pass",
  data: {
    name,
    nesting,
    line,
    column,
    file: f,
    details: {
      type: extra.suite ? "suite" : "test",
      ...(extra.error ? { error: { failureType: extra.error } } : {}),
    },
    ...(extra.skip !== undefined ? { skip: extra.skip } : {}),
    ...(extra.todo !== undefined ? { todo: extra.todo } : {}),
  },
});
const summaries = (c, success = true) => [
  { type: "test:summary", data: { file, success, counts: c } },
  { type: "test:summary", data: { success, counts: c } },
];
const counts = (
  total,
  passed,
  skipped = 0,
  failed = 0,
  cancelled = 0,
  todo = 0,
  suites = 0,
  topLevel = total,
) => ({ tests: total, passed, skipped, failed, cancelled, todo, suites, topLevel });
test("source location, exact structured ancestry, skipped reason and independent counts", async () => {
  const report = await collectSourceTestEvidence(
    [
      start("suite > display", 0, 2),
      start("same", 1, 4, 3),
      end("same", 1, 4, 3),
      start("skip", 1, 5, 3),
      end("skip", 1, 5, 3, { skip: "no Docker daemon with Linux containers on this machine" }),
      end("suite > display", 0, 2, 1, { suite: true }),
      start("second", 0, 7),
      start("same", 1, 4, 3),
      end("same", 1, 4, 3),
      end("second", 0, 7, 1, { suite: true }),
      ...summaries(counts(3, 2, 1, 0, 0, 0, 2, 2)),
    ],
    context,
  );
  assert.equal(report.complete, true);
  assert.equal(report.trust, "candidate-controlled");
  assert.equal(report.cases.length, 3);
  const skip = report.cases.find((c) => c.status === "skipped");
  assert.deepEqual(skip, {
    ...src,
    sourceLine: 5,
    sourceColumn: 3,
    namePath: ["suite > display", "skip"],
    testName: "suite > display > skip",
    status: "skipped",
    reason: "no Docker daemon with Linux containers on this machine",
  });
  assert.equal(report.cases.filter((c) => c.namePath.at(-1) === "same").length, 2);
  assert.equal(JSON.stringify(report).includes(file), false);
});
test("bare skip and todo/failure/cancelled event accounting preserved rather than turned into passes", async () => {
  const report = await collectSourceTestEvidence(
    [
      start("bare", 0, 2),
      end("bare", 0, 2, 1, { skip: true }),
      start("todo", 0, 3),
      end("todo", 0, 3, 1, { todo: true }),
      start("fail", 0, 4),
      end("fail", 0, 4, 1, { error: "testCodeFailure" }),
      start("cancel", 0, 5),
      end("cancel", 0, 5, 1, { error: "cancelledByParent" }),
      ...summaries(counts(4, 0, 1, 1, 1, 1), false),
    ],
    context,
  );
  assert.equal(report.complete, true);
  assert.equal(report.counts.passed, 0);
  assert.equal(report.cases.find((c) => c.status === "skipped").reason, "");
  assert.deepEqual(
    new Set(report.cases.map((c) => c.status)),
    new Set(["skipped", "todo", "failed", "cancelled"]),
  );
});
test("unbound source, incorrect ancestry, repeated identity and spoofed totals cannot be complete", async () => {
  const one = [start("only", 0, 2), end("only", 0, 2)];
  for (const events of [
    [
      start("outside", 0, 2, 1, "/tmp/foreign.test.ts"),
      end("outside", 0, 2, 1, {}, "/tmp/foreign.test.ts"),
      ...summaries(counts(1, 1)),
    ],
    [
      start("outer", 0, 2),
      start("child", 2, 3),
      end("child", 2, 3),
      end("outer", 0, 2),
      ...summaries(counts(2, 2)),
    ],
    [...one, ...one, ...summaries(counts(2, 2))],
    [...one, ...summaries(counts(2, 2))],
    [...one, { type: "test:summary", data: { success: true, counts: counts(1, 1) } }],
    [...one, ...summaries(counts(1, 1)), ...one],
  ]) {
    const r = await collectSourceTestEvidence(events, context);
    assert.equal(r.complete, false);
    assert.ok(r.issues.length);
    assert.equal(JSON.stringify(r).includes("/tmp/foreign"), false);
  }
});
test("synthetic file-level failure is not a declared test, hidden raw diagnostics", async () => {
  const a = start(src.sourcePath, 0, 1),
    b = end(src.sourcePath, 0, 1, 1, { error: "testCodeFailure" });
  b.data.details.error.message = "secret raw error /home/user";
  b.data.details.error.exitCode = 1;
  const r = await collectSourceTestEvidence(
    [
      a,
      b,
      { type: "test:stderr", data: { message: "raw secret /home/user" } },
      ...summaries(counts(1, 0, 0, 1), false),
    ],
    context,
  );
  assert.equal(r.complete, false);
  assert.equal(r.cases.length, 0);
  assert.ok(r.issues.includes("synthetic_file_failure"));
  assert.equal(JSON.stringify(r).includes("raw secret"), false);
});

test("file inventory and source freshness are independent of global counts", async () => {
  const events = [start("only", 0, 2), end("only", 0, 2), ...summaries(counts(1, 1))];
  const report = await collectSourceTestEvidence(events, {
    ...context,
    expectedFiles: [src.sourcePath, "src/missing.test.ts"],
    verifySources: () => false,
  });
  assert.equal(report.complete, false);
  assert.ok(report.issues.includes("file_inventory_mismatch"));
  assert.ok(report.issues.includes("source_changed_during_run"));
  assert.equal(report.fileSummaries.length, 1);
  assert.equal(report.fileSummaries[0].sourceBlob, src.sourceBlob);
  assert.equal(report.fileSummaries[0].counts.passed, 1);
});
