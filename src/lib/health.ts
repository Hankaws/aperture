/**
 * What `/api/health` answers: whether this deployment can reach its database,
 * whether every migration it ships has run there, whether it can open what was
 * saved there, and which version it is. A release is not done until the live
 * site says all of it; nobody can see it from CI or from a sandbox, so the page
 * is the place to look after a deploy.
 *
 * Pure: the route gathers the facts; tests import this directly.
 */
import { pendingMigrations } from "../../scripts/migration-plan.mjs";
import type { DbSource } from "./database-source.ts";

export type HealthFacts = {
  /** package.json's version at build time. */
  version: string;
  /** The git commit, when the host says it. */
  commit: string | null;
  database: {
    source: DbSource;
    /** Null: the database could not be reached. Otherwise the migrations it has recorded. */
    applied: string[] | null;
    /** When the first of them ran, so how old this database is. Null: not known. */
    since: string | null;
    ms: number;
  };
  /** Of the projects saved last, how many this server's key opens. Null: not looked at. */
  saved: { looked: number; opened: number } | null;
  /** The UTC day of the last copy, null before the first. Null: this site makes none, or not looked at. */
  copies: { last: string | null } | null;
  /** The migration files this build ships, as paths or names. */
  shipped: string[];
};

export type Health = {
  ok: boolean;
  version: string;
  commit: string | null;
  /** `since` tells an old database from an empty new one, which has every migration run as well. */
  database: { source: DbSource; reachable: boolean; ms: number; since: string | null };
  migrations: { shipped: number; pending: string[] };
  /** Only where the site gives out copies of its database (docs/backup.md). An old one is no outage. */
  copies?: { last: string | null };
  /** What is wrong, in words, when ok is false. */
  problems: string[];
};

export function healthReport(facts: HealthFacts): { status: 200 | 503; body: Health } {
  const reachable = facts.database.applied !== null;
  const pending = reachable
    ? pendingMigrations(facts.shipped, facts.database.applied ?? []).map((m) => m.name)
    : [];
  const problems: string[] = [];
  if (facts.database.source === "missing")
    problems.push(
      "The host started this site without its database (DATABASE_URL is not set), so nobody can sign in or save. Publish it again.",
    );
  else if (!reachable) problems.push("The database cannot be reached.");
  if (pending.length > 0)
    problems.push(
      `${pending.length === 1 ? "A migration has" : `${pending.length} migrations have`} not run: ${pending.join(", ")}. Run npm run db:migrate against this database.`,
    );
  // One that opens is enough: a single row can be broken, but another key opens none of them.
  if (facts.saved && facts.saved.looked > 0 && facts.saved.opened === 0)
    problems.push(
      "Saved projects cannot be opened: this server has another key than the one they were saved with.",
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
        since: facts.database.since,
      },
      migrations: { shipped: facts.shipped.length, pending },
      ...(facts.copies && { copies: facts.copies }),
      problems,
    },
  };
}
