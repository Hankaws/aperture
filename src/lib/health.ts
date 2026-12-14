/**
 * What `/api/health` answers: whether this deployment can reach its database,
 * whether every migration it ships has run there, and which version it is. A
 * release is not done until the live site says all three; nobody can see them
 * from CI or from a sandbox, so the page is the place to look after a deploy.
 *
 * Pure: the route gathers the facts; tests import this directly.
 */
import { pendingMigrations } from "../../scripts/migration-plan.mjs";

export type HealthFacts = {
  /** package.json's version at build time. */
  version: string;
  /** The git commit, when the host says it. */
  commit: string | null;
  database: {
    source: "neon" | "pglite";
    /** Null: the database could not be reached. Otherwise the migrations it has recorded. */
    applied: string[] | null;
    ms: number;
  };
  /** The migration files this build ships, as paths or names. */
  shipped: string[];
};

export type Health = {
  ok: boolean;
  version: string;
  commit: string | null;
  database: { source: "neon" | "pglite"; reachable: boolean; ms: number };
  migrations: { shipped: number; pending: string[] };
  /** What is wrong, in words, when ok is false. */
  problems: string[];
};

export function healthReport(facts: HealthFacts): { status: 200 | 503; body: Health } {
  const reachable = facts.database.applied !== null;
  const pending = reachable
    ? pendingMigrations(facts.shipped, facts.database.applied ?? []).map((m) => m.name)
    : [];
  const problems: string[] = [];
  if (!reachable) problems.push("The database cannot be reached.");
  if (pending.length > 0)
    problems.push(
      `${pending.length === 1 ? "A migration has" : `${pending.length} migrations have`} not run: ${pending.join(", ")}. Run npm run db:migrate against this database.`,
    );
  const ok = problems.length === 0;
  return {
    status: ok ? 200 : 503,
    body: {
      ok,
      version: facts.version,
      commit: facts.commit,
      database: {
        source: facts.database.source,
        reachable,
        ms: Math.round(facts.database.ms),
      },
      migrations: { shipped: facts.shipped.length, pending },
      problems,
    },
  };
}
