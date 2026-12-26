import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { healthReport, type HealthFacts } from "../health.ts";
import { closedAnswer } from "../site-closed.ts";
import {
  ALERT_THRESHOLDS,
  RUNBOOK,
  RUNBOOK_SECTIONS,
  evaluateHealth,
  failsAt,
  type AlertInput,
} from "./health-alerts.ts";

const NOW = Date.parse("2026-12-25T12:00:00Z");
const SINCE = "2026-08-14T09:30:00.000Z";

const shipped = ["/migrations/0001_auth.sql", "/migrations/0023_rate_limits.sql"];

function facts(over: Partial<HealthFacts["database"]> = {}): HealthFacts {
  return {
    version: "0.56.1",
    commit: "84b4589abcde",
    database: {
      source: "neon",
      applied: ["0001_auth.sql", "0023_rate_limits.sql"],
      since: SINCE,
      ms: 12.4,
      ...over,
    },
    saved: { looked: 20, opened: 20 },
    copies: null,
    shipped,
  };
}

/** A real answer of /api/health, as the route builds it. */
function answer(over: Partial<HealthFacts["database"]> = {}, copies: HealthFacts["copies"] = null) {
  const report = healthReport({ ...facts(over), copies });
  return { status: report.status, body: JSON.parse(JSON.stringify(report.body)) as unknown };
}

const ids = (input: Partial<AlertInput> & Pick<AlertInput, "status" | "body">) =>
  evaluateHealth({ now: NOW, ...input }).alerts.map((a) => a.id);

test("a healthy answer from the real health report is ok", () => {
  const report = evaluateHealth({ ...answer(), now: NOW });
  assert.equal(report.severity, "ok");
  assert.deepEqual(
    report.alerts.map((a) => a.id),
    ["healthy"],
  );
  assert.deepEqual(report.health, {
    status: 200,
    ok: true,
    version: "0.56.1",
    commit: "84b4589abcde",
    database: { source: "neon", reachable: true, ms: 12, since: SINCE },
    copies: null,
    closed: false,
  });
});

test("the evaluator reads the health contract and adds nothing to it", () => {
  const { body } = answer();
  assert.deepEqual(Object.keys(body as object).sort(), [
    "commit",
    "database",
    "migrations",
    "ok",
    "problems",
    "version",
  ]);
  const readiness = readFileSync(
    new URL("../security/production-readiness.test.ts", import.meta.url),
    "utf8",
  );
  assert.match(readiness, /the health page answers with its known fields only/);
});

test("a database that cannot be reached, a missing database and a pending migration page", () => {
  for (const over of [
    { applied: null },
    { source: "missing" as const, applied: null, since: null },
    { applied: ["0001_auth.sql"] },
  ]) {
    const report = evaluateHealth({ ...answer(over), now: NOW });
    assert.equal(report.severity, "page", JSON.stringify(over));
    assert.ok(report.alerts.some((a) => a.id === "unhealthy"));
    assert.ok(report.alerts.every((a) => a.runbook.startsWith(RUNBOOK)));
  }
  const pending = evaluateHealth({ ...answer({ applied: ["0001_auth.sql"] }), now: NOW });
  assert.match(pending.alerts.find((a) => a.id === "unhealthy")!.summary, /0023_rate_limits\.sql/);
});

test("saved projects that the key cannot open page", () => {
  const report = healthReport({ ...facts(), saved: { looked: 20, opened: 0 } });
  assert.equal(
    evaluateHealth({ status: report.status, body: report.body, now: NOW }).severity,
    "page",
  );
});

test("an unreachable site, and an answer that is not a health report, page", () => {
  assert.deepEqual(ids({ status: null, body: null }), ["unreachable"]);
  for (const body of [null, "<html>Bad gateway</html>", [], { error: "x" }, "ok", 42]) {
    const report = evaluateHealth({ status: 502, body, now: NOW });
    assert.equal(report.severity, "page", JSON.stringify(body));
    assert.deepEqual(
      report.alerts.map((a) => a.id),
      ["no-health-report"],
    );
  }
});

test("a site on a database in its memory pages even when it says it is well", () => {
  const report = evaluateHealth({ ...answer({ source: "pglite" }), now: NOW });
  assert.equal(report.severity, "page");
  assert.ok(report.alerts.some((a) => a.id === "database-in-memory"));
});

test("a database first used on another day than the one written down pages", () => {
  const changed = evaluateHealth({
    ...answer({ since: "2026-12-24T03:00:00.000Z" }),
    expectedSince: SINCE,
    now: NOW,
  });
  assert.equal(changed.severity, "page");
  assert.ok(changed.alerts.some((a) => a.id === "database-changed"));
  const same = evaluateHealth({ ...answer(), expectedSince: SINCE, now: NOW });
  assert.equal(same.severity, "ok");
  const young = evaluateHealth({ ...answer({ since: "2026-12-24T03:00:00.000Z" }), now: NOW });
  assert.equal(young.severity, "warn");
  assert.ok(young.alerts.some((a) => a.id === "database-new"));
});

test("another version than the one expected warns", () => {
  const report = evaluateHealth({ ...answer(), expectedVersion: "0.57.0", now: NOW });
  assert.equal(report.severity, "warn");
  assert.deepEqual(
    report.alerts.map((a) => a.id),
    ["version-differs"],
  );
});

test("a slow database or a slow answer warns, and a very slow one pages", () => {
  const slow = (ms: number) => evaluateHealth({ ...answer({ ms }), now: NOW }).severity;
  assert.equal(slow(ALERT_THRESHOLDS.databaseSlowMs - 1), "ok");
  assert.equal(slow(ALERT_THRESHOLDS.databaseSlowMs), "warn");
  assert.equal(slow(ALERT_THRESHOLDS.databaseVerySlowMs), "page");
  const took = (responseMs: number) =>
    evaluateHealth({ ...answer(), responseMs, now: NOW }).severity;
  assert.equal(took(500), "ok");
  assert.equal(took(ALERT_THRESHOLDS.responseSlowMs), "warn");
  assert.equal(took(ALERT_THRESHOLDS.responseVerySlowMs), "page");
});

test("error rate and availability from a monitor warn and page at their thresholds", () => {
  const at = (extra: Partial<AlertInput>) =>
    evaluateHealth({ ...answer(), ...extra, now: NOW }).severity;
  assert.equal(at({ errorRate: 0.005 }), "ok");
  assert.equal(at({ errorRate: 0.01 }), "warn");
  assert.equal(at({ errorRate: 0.05 }), "page");
  assert.equal(at({ availability: 0.999 }), "ok");
  assert.equal(at({ availability: 0.995 }), "warn");
  assert.equal(at({ availability: 0.98 }), "page");
  assert.equal(at({ errorRate: Number.NaN, availability: null }), "ok");
});

test("nightly copies: fresh is ok, past the proposed recovery point warns, past three days pages", () => {
  const copy = (last: string | null) => evaluateHealth({ ...answer({}, { last }), now: NOW });
  assert.equal(copy("2026-12-25").severity, "ok");
  // 00:00 UTC on 24 December is 36 hours before noon on the 25th: past the proposed 30 hours.
  assert.equal(copy("2026-12-24").severity, "warn");
  const morning = evaluateHealth({
    ...answer({}, { last: "2026-12-24" }),
    now: Date.parse("2026-12-25T04:00:00Z"),
  });
  assert.equal(morning.severity, "ok");
  // 00:00 UTC on 23 December is 60 hours before noon on the 25th.
  assert.equal(copy("2026-12-23").severity, "warn");
  assert.ok(copy("2026-12-23").alerts.some((a) => a.id === "backup-late"));
  assert.equal(copy("2026-12-22").severity, "page");
  assert.ok(copy("2026-12-22").alerts.some((a) => a.id === "backup-stale"));
  assert.equal(copy(null).severity, "warn");
  assert.ok(copy(null).alerts.some((a) => a.id === "backup-never"));
  // A site that makes no copies has no copies field, and is not asked about them.
  assert.equal(evaluateHealth({ ...answer(), now: NOW }).severity, "ok");
  const bad = answer();
  (bad.body as { copies: unknown }).copies = { last: "yesterday" };
  assert.deepEqual(ids(bad), ["backup-date-unreadable"]);
  const future = answer();
  (future.body as { copies: unknown }).copies = { last: "2027-01-10" };
  assert.deepEqual(ids(future), ["backup-date-future"]);
  for (const a of copy("2026-12-22").alerts) assert.equal(a.runbook, RUNBOOK_SECTIONS.backup);
});

test("the proposed backup thresholds follow the nightly cadence, the proposed RPO and Site watch", () => {
  assert.equal(ALERT_THRESHOLDS.backupWarnAfterMs, 30 * 3_600_000);
  assert.equal(ALERT_THRESHOLDS.backupPageAfterMs, 72 * 3_600_000);
  assert.equal(ALERT_THRESHOLDS.nightlyCadenceMs, 24 * 3_600_000);
});

test("closed for a repair: the real closed answer pages unless the close was planned", async () => {
  const closed = closedAnswer({ path: "/api/health", accept: null, version: "0.56.1" }, true)!;
  const body = await closed.json();
  assert.deepEqual(body, {
    ok: false,
    version: "0.56.1",
    problems: ["Aperture is closed for a repair."],
  });
  const unexpected = evaluateHealth({ status: closed.status, body, now: NOW });
  assert.equal(unexpected.severity, "page");
  assert.deepEqual(
    unexpected.alerts.map((a) => a.id),
    ["closed-unexpected"],
  );
  assert.equal(unexpected.health.closed, true);
  const repair = evaluateHealth({ status: closed.status, body, maintenance: "repair", now: NOW });
  assert.equal(repair.severity, "warn");
  const restoreAnswer = closedAnswer(
    { path: "/api/health", accept: null, version: "0.56.1" },
    "restore",
  )!;
  const restore = evaluateHealth({
    status: restoreAnswer.status,
    body: await restoreAnswer.json(),
    maintenance: "restore",
    now: NOW,
  });
  assert.equal(restore.severity, "warn");
  assert.equal(restore.alerts[0]!.runbook, RUNBOOK_SECTIONS.backup);
  // Planned, but the site is open.
  const notSeen = evaluateHealth({ ...answer(), maintenance: "restore", now: NOW });
  assert.equal(notSeen.severity, "warn");
  assert.ok(notSeen.alerts.some((a) => a.id === "maintenance-not-seen"));
});

test("the output is secret-free: unknown fields and keys in problems are not passed on", () => {
  const secret = "sk-ant-api03-" + "a1B2c3D4e5F6g7H8i9J0".repeat(4);
  const body = {
    ok: false,
    version: "0.56.1",
    commit: "postgres://app:hunter2secret@db/x",
    database: { source: "neon", reachable: false, ms: 3, since: null, password: "hunter2secret" },
    problems: [
      "The database cannot be reached. " + secret,
      "postgres://app:hunter2secret@db.example/neondb failed",
    ],
    stack: "Error: at /srv/app.ts",
    env: { DATABASE_URL: "postgres://app:hunter2secret@db/x" },
    token: secret,
  };
  const text = JSON.stringify(evaluateHealth({ status: 503, body, now: NOW }));
  for (const leak of ["hunter2secret", secret, "stack", "/srv/app.ts", "DATABASE_URL", "env"])
    assert.ok(!text.includes(leak), leak);
  const extra = evaluateHealth({
    ...(() => {
      const a = answer();
      (a.body as Record<string, unknown>).secretField = secret;
      return a;
    })(),
    now: NOW,
  });
  assert.ok(!JSON.stringify(extra).includes(secret));
  assert.ok(!JSON.stringify(extra).includes("secretField"));
});

test("every runbook link names a heading in the runbook", () => {
  const doc = readFileSync(new URL("../../../" + RUNBOOK, import.meta.url), "utf8");
  const anchors = new Set(
    [...doc.matchAll(/^#{2,3} (.+)$/gm)].map(
      (m) =>
        "#" +
        m[1]!
          .toLowerCase()
          .replace(/[^\w\- ]/g, "")
          .replace(/ /g, "-"),
    ),
  );
  for (const link of Object.values(RUNBOOK_SECTIONS)) {
    const anchor = link.slice(RUNBOOK.length);
    assert.ok(anchors.has(anchor), anchor);
  }
});

test("fail-on decides which severity exits non-zero", () => {
  assert.equal(failsAt("ok", "page"), false);
  assert.equal(failsAt("warn", "page"), false);
  assert.equal(failsAt("page", "page"), true);
  assert.equal(failsAt("warn", "warn"), true);
  assert.equal(failsAt("ok", "warn"), false);
});

// The command line, run as a monitor would run it. No network: files and stdin only.
const script = fileURLToPath(new URL("../../../scripts/health-probe.ts", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "health-probe-"));

function probe(args: string[], stdin?: string) {
  const run = spawnSync(process.execPath, ["--experimental-strip-types", script, ...args], {
    input: stdin ?? "",
    encoding: "utf8",
    env: { ...process.env, NO_PROXY: "*", no_proxy: "*" },
  });
  return { code: run.status, out: run.stdout, err: run.stderr };
}

function fixture(name: string, value: unknown): string {
  const path = join(dir, name);
  writeFileSync(path, typeof value === "string" ? value : JSON.stringify(value));
  return path;
}

test("the probe exits 0 when well, 1 when it pages, and 1 on warn only with --fail-on warn", () => {
  const well = fixture("well.json", answer().body);
  const ok = probe(["--fixture", well, "--now", "2026-12-25T12:00:00Z"]);
  assert.equal(ok.code, 0, ok.err);
  assert.match(ok.out, /^Severity: ok/);

  const down = fixture("down.json", { status: null, body: null });
  const paged = probe(["--fixture", down, "--json"]);
  assert.equal(paged.code, 1);
  assert.equal(JSON.parse(paged.out).severity, "page");

  const late = fixture("late.json", answer({}, { last: "2026-12-23" }).body);
  assert.equal(probe(["--fixture", late, "--now", "2026-12-25T12:00:00Z"]).code, 0);
  assert.equal(
    probe(["--fixture", late, "--now", "2026-12-25T12:00:00Z", "--fail-on", "warn"]).code,
    1,
  );
});

test("the probe reads stdin, a bare report or a probe record, with the status given", () => {
  const record = JSON.stringify({ ...answer(), responseMs: 12_000 });
  const slow = probe(["--stdin", "--json"], record);
  assert.equal(slow.code, 1);
  assert.ok(JSON.parse(slow.out).alerts.some((a: { id: string }) => a.id === "response-very-slow"));

  const html = probe(["--stdin", "--status", "503"], "<html>Service unavailable</html>");
  assert.equal(html.code, 1);
  assert.match(html.out, /no-health-report/);

  const errors = probe(["--stdin", "--error-rate", "0.2", "--json"], JSON.stringify(answer().body));
  assert.equal(errors.code, 1);
  assert.ok(JSON.parse(errors.out).alerts.some((a: { id: string }) => a.id === "errors-high"));
});

test("the probe prints nothing secret from a malformed or hostile answer", () => {
  const secret = "ghp_" + "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8";
  const hostile = fixture("hostile.json", {
    status: 500,
    body: { ok: false, version: secret, problems: ["boom " + secret], trace: secret },
  });
  const run = probe(["--fixture", hostile, "--json"]);
  assert.equal(run.code, 1);
  assert.ok(!run.out.includes(secret));
  assert.ok(!run.out.includes("trace"));
});

test("the probe refuses bad arguments with exit 2, and never takes a URL with a password", () => {
  assert.equal(probe([]).code, 2);
  assert.equal(probe(["--fixture"]).code, 2);
  assert.equal(probe(["--fixture", join(dir, "missing.json")]).code, 2);
  assert.equal(probe(["--stdin", "--url", "https://example.invalid/api/health"]).code, 2);
  assert.equal(probe(["--stdin", "--fail-on", "loud"], "{}").code, 2);
  assert.equal(probe(["--stdin", "--maintenance", "maybe"], "{}").code, 2);
  assert.equal(probe(["--stdin", "--error-rate", "3"], "{}").code, 2);
  const withPassword = probe(["--url", "https://user:hunter2secret@example.invalid/api/health"]);
  assert.equal(withPassword.code, 2);
  assert.ok(!(withPassword.out + withPassword.err).includes("hunter2secret"));
  const unknown = probe(["--stdin", "--wat"], "{}");
  assert.equal(unknown.code, 2);
});
