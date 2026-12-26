import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import {
  COLLECTION_ENABLED_DEFAULT,
  MEASURE_FAMILIES,
  MIN_CELL_COUNT,
  NEVER_COLLECT,
  OWNER_APPROVAL_CHECKLIST,
  PROPOSED_MEASURES,
  RETENTION_DAYS,
  evaluateMeasuresDesign,
  isForbiddenField,
  isUtcDay,
  sensitiveValueKind,
  validateMeasureCatalog,
  validateMeasureEvent,
} from "./product-measures.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const script = fileURLToPath(
  new URL("../../../scripts/product-measures-check.ts", import.meta.url),
);
const lib = fileURLToPath(new URL("./product-measures.ts", import.meta.url));

function runCli(args: string[]) {
  return spawnSync(process.execPath, ["--experimental-strip-types", script, ...args], {
    cwd: root,
    encoding: "utf8",
    timeout: 60_000,
  });
}

function withRecord(record: unknown, run: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "product-measures-"));
  try {
    const path = join(dir, "record.json");
    writeFileSync(path, typeof record === "string" ? record : JSON.stringify(record));
    run(path);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const codes = (violations: { code: string }[]) => violations.map((v) => v.code);

const goodCell = {
  measure: "check_findings",
  day: "2026-12-25",
  dimensions: { surface: "cli", category: "skipped_tests" },
  count: 42,
};

test("collection is disabled by default", () => {
  assert.equal(COLLECTION_ENABLED_DEFAULT, false);
  const report = evaluateMeasuresDesign();
  assert.equal(report.collectionEnabled, false);
  assert.equal(report.ownerApproved, false);
  assert.equal(report.designOnly, true);
});

test("the valid proposed catalog passes, and covers the five families", () => {
  assert.deepEqual(validateMeasureCatalog(PROPOSED_MEASURES), []);
  const report = evaluateMeasuresDesign();
  assert.equal(report.status, "passed");
  assert.deepEqual(report.violations, []);
  for (const family of MEASURE_FAMILIES)
    assert.ok(
      PROPOSED_MEASURES.some((m) => m.family === family),
      family,
    );
  assert.equal(MIN_CELL_COUNT, 10);
  assert.equal(RETENTION_DAYS, 90);
  assert.ok(NEVER_COLLECT.includes("source code"));
  assert.ok(NEVER_COLLECT.includes("raw IP addresses"));
  assert.ok(OWNER_APPROVAL_CHECKLIST.some((item) => item.id === "privacy_page"));
});

test("collection turned on without the owner's explicit approval fails closed", () => {
  for (const ownerApproved of [undefined, false, "true", 1, "yes"]) {
    const report = evaluateMeasuresDesign({ collectionEnabled: true, ownerApproved });
    assert.equal(report.status, "failed", String(ownerApproved));
    assert.ok(codes(report.violations).includes("collection_without_approval"));
  }
  // Anything but exactly false counts as on.
  assert.equal(evaluateMeasuresDesign({ collectionEnabled: "false" }).status, "failed");
  // Even with approval recorded, the approved catalog itself still passes its rules.
  const approved = evaluateMeasuresDesign({ collectionEnabled: true, ownerApproved: true });
  assert.equal(approved.status, "passed");
  assert.equal(approved.collectionEnabled, true);
});

test("a valid aggregate cell passes", () => {
  assert.deepEqual(validateMeasureEvent(goodCell), []);
  assert.deepEqual(
    validateMeasureEvent({
      measure: "check_latency",
      day: "2026-12-01",
      dimensions: { bucket: "1s_5s" },
      count: 10,
    }),
    [],
  );
  assert.deepEqual(
    validateMeasureEvent({ measure: "task_outcomes", day: "2026-12-01", count: 0 }),
    [],
  );
});

test("forbidden PII and content field keys are rejected, wherever they appear", () => {
  for (const key of [
    "code",
    "sourceCode",
    "diff",
    "prompt",
    "response",
    "file_path",
    "fileName",
    "repo",
    "repository_url",
    "commitMessage",
    "email",
    "username",
    "userId",
    "user_id",
    "account-id",
    "ip",
    "ipAddress",
    "cookie",
    "token",
    "deviceFingerprint",
  ]) {
    assert.ok(isForbiddenField(key), key);
    const top = validateMeasureEvent({ ...goodCell, [key]: "x" });
    assert.ok(codes(top).includes("forbidden_field"), key);
    const nested = validateMeasureEvent({
      ...goodCell,
      dimensions: { surface: "cli", [key]: "cli" },
    });
    assert.ok(codes(nested).includes("forbidden_field"), `nested ${key}`);
  }
  for (const key of ["measure", "day", "dimensions", "count", "suppressed", "surface", "category"])
    assert.equal(isForbiddenField(key), false, key);
});

test("unknown fields are rejected even when they are not on the forbidden list", () => {
  const violations = validateMeasureEvent({ ...goodCell, extra: 1 });
  assert.ok(codes(violations).includes("unknown_field"));
});

test("free-text and high-cardinality strings are rejected", () => {
  const sentence = validateMeasureEvent({
    ...goodCell,
    dimensions: { category: "the test was skipped because it was slow" },
  });
  assert.ok(codes(sentence).includes("free_text"));
  const unknown = validateMeasureEvent({ ...goodCell, dimensions: { category: "something_else" } });
  assert.ok(codes(unknown).includes("value_not_allowed"));
  const unknownDimension = validateMeasureEvent({ ...goodCell, dimensions: { colour: "red" } });
  assert.ok(codes(unknownDimension).includes("unknown_dimension"));
  const notString = validateMeasureEvent({ ...goodCell, dimensions: { category: ["lint"] } });
  assert.ok(codes(notString).includes("free_text"));

  const openDimension = PROPOSED_MEASURES.map((m, i) =>
    i === 0 ? { ...m, dimensions: { surface: [] } } : m,
  );
  assert.ok(codes(validateMeasureCatalog(openDimension)).includes("free_text"));
  const many = PROPOSED_MEASURES.map((m, i) =>
    i === 0 ? { ...m, dimensions: { surface: Array.from({ length: 30 }, (_, n) => `v${n}`) } } : m,
  );
  assert.ok(codes(validateMeasureCatalog(many)).includes("free_text"));
});

test("raw IP, email, repository URL and path values are rejected", () => {
  const samples: [string, string][] = [
    ["203.0.113.7", "an IP address"],
    ["person@example.com", "an email address"],
    ["Hankaws/aperture", "a repository name"],
    ["src/lib/ops/product-measures.ts", "a file path"],
  ];
  for (const [value, what] of samples) {
    assert.equal(sensitiveValueKind(value), what, value);
    const violations = validateMeasureEvent({ ...goodCell, dimensions: { category: value } });
    assert.ok(codes(violations).includes("sensitive_value"), value);
  }
  const url = ["https:", "", "example.com", "Hankaws", "aperture"].join("/");
  assert.equal(sensitiveValueKind(url), "a URL");
  assert.ok(
    codes(validateMeasureEvent({ ...goodCell, dimensions: { surface: url } })).includes(
      "sensitive_value",
    ),
  );
  assert.equal(sensitiveValueKind("2001:db8::1"), "an IP address");
  assert.equal(sensitiveValueKind("skipped_tests"), null);
  assert.equal(sensitiveValueKind("250ms_1s"), null);
});

test("the k-anonymity threshold is enforced", () => {
  for (let count = 1; count < MIN_CELL_COUNT; count += 1) {
    const violations = validateMeasureEvent({ ...goodCell, count });
    assert.ok(codes(violations).includes("below_threshold"), String(count));
  }
  assert.deepEqual(validateMeasureEvent({ ...goodCell, count: MIN_CELL_COUNT }), []);
  // A suppressed cell is allowed only without its count.
  const { count: _count, ...withoutCount } = goodCell;
  assert.deepEqual(validateMeasureEvent({ ...withoutCount, suppressed: true }), []);
  assert.ok(
    codes(validateMeasureEvent({ ...goodCell, count: 3, suppressed: true })).includes(
      "below_threshold",
    ),
  );
  // The threshold cannot be lowered.
  assert.ok(
    codes(validateMeasureEvent({ ...goodCell, count: 5 }, { minCellCount: 2 })).includes(
      "below_threshold",
    ),
  );
  for (const count of [-1, 1.5, "12", undefined])
    assert.ok(
      codes(validateMeasureEvent({ ...goodCell, count })).includes("bad_count"),
      String(count),
    );
});

test("a day must be a real UTC day", () => {
  assert.equal(isUtcDay("2026-12-25"), true);
  assert.equal(isUtcDay("2026-02-30"), false);
  assert.equal(isUtcDay("2026-12-25T10:00:00Z"), false);
  assert.ok(
    codes(validateMeasureEvent({ ...goodCell, day: "2026-12-25T10:00" })).includes("bad_day"),
  );
});

test("a catalog missing a family, or repeating an id, is rejected", () => {
  const missing = PROPOSED_MEASURES.filter((m) => m.family !== "latency");
  assert.ok(codes(validateMeasureCatalog(missing)).includes("missing_family"));
  const doubled = [...PROPOSED_MEASURES, PROPOSED_MEASURES[0]!];
  assert.ok(codes(validateMeasureCatalog(doubled)).includes("duplicate_measure"));
  assert.ok(codes(validateMeasureCatalog({})).includes("catalog_shape"));
});

test("the design check reports cells that break a rule", () => {
  const report = evaluateMeasuresDesign({ events: [goodCell, { ...goodCell, count: 2 }] });
  assert.equal(report.status, "failed");
  assert.equal(report.eventsChecked, 2);
  assert.equal(report.violations[0]?.where, "events[1].event.count");
});

test("the CLI --json run passes offline, and fails on a bad record", () => {
  const ok = runCli(["--json"]);
  assert.equal(ok.status, 0, ok.stderr);
  const report = JSON.parse(ok.stdout) as { status: string; collectionEnabled: boolean };
  assert.equal(report.status, "passed");
  assert.equal(report.collectionEnabled, false);

  const text = runCli([]);
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /DESIGN ONLY/);
  assert.match(text.stdout, /Passed/);

  withRecord({ collectionEnabled: true }, (path) => {
    const bad = runCli(["--record", path, "--json"]);
    assert.equal(bad.status, 1);
    assert.match(bad.stdout, /collection_without_approval/);
  });
  withRecord({ events: [{ ...goodCell, email: "a@example.com" }] }, (path) => {
    assert.equal(runCli(["--record", path]).status, 1);
  });
  withRecord({ events: [goodCell] }, (path) => {
    assert.equal(runCli(["--record", path]).status, 0);
  });
  withRecord("not json", (path) => {
    assert.equal(runCli(["--record", path]).status, 2);
  });
  assert.equal(runCli(["--nope"]).status, 2);
  assert.equal(runCli(["--help"]).status, 0);
});

test("the check changes nothing in the working tree", () => {
  const status = () =>
    spawnSync("git", ["status", "--porcelain"], { cwd: root, encoding: "utf8" }).stdout;
  const before = status();
  runCli(["--json"]);
  assert.equal(status(), before);
});

test("the checker never calls process.exit and has no network, database or collection call", () => {
  for (const path of [script, lib]) {
    const source = readFileSync(path, "utf8");
    assert.doesNotMatch(source, /process\.exit\(/, path);
    assert.doesNotMatch(
      source,
      /writeFile|appendFile|mkdir|execFile|execSync|spawn|fetch\(|XMLHttpRequest|sendBeacon|node:https?|node:net|node:dgram|WebSocket|https?:\/\/|\b(insert into|select .* from)\b|from ["'].*(db|database|pg|sql|count|analytics|telemetry)/i,
      path,
    );
    const imports = [...source.matchAll(/from\s+["']([^"']+)["']/g)].map((m) => m[1]);
    for (const specifier of imports)
      assert.ok(
        specifier === "node:fs" || specifier === "../src/lib/ops/product-measures.ts",
        `${path} imports ${specifier}`,
      );
  }
  assert.match(readFileSync(script, "utf8"), /process\.exitCode = main\(\)/);
});

test("nothing in the app imports the measures design, so no collection is wired", () => {
  const found = spawnSync(
    "git",
    [
      "grep",
      "--untracked",
      "-l",
      "ops/product-measures",
      "--",
      "src",
      "server",
      "packages",
      "scripts",
    ],
    { cwd: root, encoding: "utf8" },
  )
    .stdout.split("\n")
    .filter(Boolean)
    .sort();
  assert.deepEqual(found, [
    "scripts/product-measures-check.ts",
    "src/lib/ops/product-measures.test.ts",
  ]);
});
