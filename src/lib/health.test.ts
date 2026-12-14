import { test } from "node:test";
import assert from "node:assert/strict";
import { healthReport, type HealthFacts } from "./health.ts";

const shipped = [
  "/migrations/0001_auth.sql",
  "/migrations/0022_billing_orgs.sql",
  "/migrations/0023_rate_limits.sql",
];

function facts(over: Partial<HealthFacts["database"]> = {}): HealthFacts {
  return {
    version: "0.47.0",
    commit: "84b4589",
    database: {
      source: "neon",
      applied: ["0001_auth.sql", "0022_billing_orgs.sql", "0023_rate_limits.sql"],
      ms: 12.4,
      ...over,
    },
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
    database: { source: "neon", reachable: true, ms: 12 },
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
