import { test } from "node:test";
import assert from "node:assert/strict";
import { healthReport, type HealthFacts } from "./health.ts";

const shipped = [
  "/migrations/0001_auth.sql",
  "/migrations/0022_billing_orgs.sql",
  "/migrations/0023_rate_limits.sql",
];

const since = "2026-08-14T09:30:00.000Z";

function facts(
  over: Partial<HealthFacts["database"]> = {},
  saved: HealthFacts["saved"] = { looked: 20, opened: 20 },
  copies: HealthFacts["copies"] = null,
  room: HealthFacts["room"] = null,
): HealthFacts {
  return {
    version: "0.47.0",
    commit: "84b4589",
    database: {
      source: "neon",
      applied: ["0001_auth.sql", "0022_billing_orgs.sql", "0023_rate_limits.sql"],
      since,
      ms: 12.4,
      ...over,
    },
    saved,
    copies,
    room,
    shipped,
  };
}

test("a deployment with its database reachable and every migration run is healthy", () => {
  const { status, body } = healthReport(facts());
  assert.equal(status, 200);
  assert.deepEqual(body, {
    ok: true,
    version: "0.47.0",
    commit: "84b4589",
    database: { source: "neon", reachable: true, ms: 12, since },
    migrations: { shipped: 3, pending: [] },
    problems: [],
  });
});

test("a migration the build ships but the database has not run is named, and the answer is 503", () => {
  // What 0.47.0 would look like had the build's db:migrate not reached the live database.
  const { status, body } = healthReport(
    facts({ applied: ["0001_auth.sql", "0022_billing_orgs.sql"] }),
  );
  assert.equal(status, 503);
  assert.equal(body.ok, false);
  assert.deepEqual(body.migrations.pending, ["0023_rate_limits.sql"]);
  assert.deepEqual(body.problems, [
    "A migration has not run: 0023_rate_limits.sql. Run npm run db:migrate against this database.",
  ]);
  assert.match(
    healthReport(facts({ applied: ["0001_auth.sql"] })).body.problems[0]!,
    /^2 migrations have not run: 0022_billing_orgs\.sql, 0023_rate_limits\.sql\./,
  );
});

test("a database that cannot be reached is said, without guessing at migrations", () => {
  const { status, body } = healthReport(facts({ applied: null }));
  assert.equal(status, 503);
  assert.equal(body.database.reachable, false);
  assert.deepEqual(body.migrations.pending, []);
  assert.deepEqual(body.problems, ["The database cannot be reached."]);
});

test("migrations the database has from elsewhere do not count against it", () => {
  const { body } = healthReport(
    facts({ applied: [...facts().database.applied!, "0099_from_a_branch.sql"] }),
  );
  assert.equal(body.ok, true);
});

test("a published site without its database says so, and is not called healthy", () => {
  const { status, body } = healthReport(facts({ source: "missing", applied: null, since: null }));
  assert.equal(status, 503);
  assert.equal(body.database.reachable, false);
  assert.equal(body.problems.length, 1);
  assert.match(body.problems[0]!, /without its database \(DATABASE_URL is not set\)/);
});

test("saved projects that none of the server's keys open are a problem; one broken row is not", () => {
  const with_ = (looked: number, opened: number) => healthReport(facts({}, { looked, opened }));
  assert.equal(with_(20, 0).status, 503);
  assert.match(with_(3, 0).body.problems[0]!, /^Saved projects cannot be opened: .*another key/);
  assert.equal(with_(20, 19).status, 200);
  // Nobody has saved anything yet, or it could not be looked at.
  assert.equal(with_(0, 0).status, 200);
  assert.equal(healthReport(facts({}, null)).status, 200);
});

test("a site that makes copies says when the last was made, and is no less healthy without one", () => {
  const report = (copies: HealthFacts["copies"]) => healthReport(facts({}, null, copies));
  assert.deepEqual(report({ last: "2026-12-25" }).body.copies, { last: "2026-12-25" });
  assert.deepEqual(report({ last: null }).body.copies, { last: null });
  assert.equal(report({ last: null }).status, 200);
  assert.ok(!("copies" in report(null).body));
});

test("a database that is full is a problem, though it still answers", () => {
  const MB = 1024 * 1024;
  const report = (used: number, allowed: number | null) =>
    healthReport(facts({}, null, null, { used: used * MB, allowed: allowed && allowed * MB }));
  assert.equal(report(1003, 1024).status, 200);
  assert.deepEqual(report(1003, 1024).body.room, { usedMb: 1003, allowedMb: 1024 });
  assert.equal(report(1004, 1024).status, 503);
  assert.deepEqual(report(1024, 1024).body.problems, [
    "The database is as good as full: its host allows 1024 MB. Once it is full, nobody can sign in or save.",
  ]);
  // A host that names no limit, and one that does not say how large the database is.
  assert.deepEqual(report(90_000, null).body.room, { usedMb: 90_000, allowedMb: null });
  assert.equal(report(90_000, null).status, 200);
  assert.ok(!("room" in healthReport(facts()).body));
});
