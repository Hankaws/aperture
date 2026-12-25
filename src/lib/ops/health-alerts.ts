/**
 * Phase 8.3: turns what `/api/health` answers, and what a monitor saw around it, into alerts with
 * a severity and the runbook section to follow. docs/phase-8-incident-support-runbooks.md.
 *
 * Pure and offline: nothing here asks the site, a database or a monitor. The caller hands in the
 * answer (scripts/health-probe.ts does that from a file, stdin or one request). The output holds
 * only known fields and fixed words, so a health answer that carried something else, or a secret,
 * is not passed on.
 *
 * `/api/health` itself is not changed: it keeps its known fields
 * (src/lib/security/production-readiness.test.ts).
 */
import { isRecord } from "../guards.ts";
import { redactSecrets } from "../security/redact.ts";
import {
  NIGHTLY_CADENCE_MS,
  PROPOSED_TARGETS,
  SITE_WATCH_STALE_MS,
} from "../backup/recovery-objectives.ts";
import { NEW_DATABASE_DAYS } from "../release-verify.ts";

export type Severity = "ok" | "warn" | "page";

const RANK: Record<Severity, number> = { ok: 0, warn: 1, page: 2 };

export const RUNBOOK = "docs/phase-8-incident-support-runbooks.md";

/** Each alert names one of these. The headings in the runbook make these anchors. */
export const RUNBOOK_SECTIONS = {
  triage: `${RUNBOOK}#severity-levels-and-triage`,
  health: `${RUNBOOK}#health-endpoint-degradation-database-outage-or-elevated-5xx`,
  backup: `${RUNBOOK}#missed-or-failed-nightly-backup-and-the-restore-lock`,
  deletion: `${RUNBOOK}#account-deletion-failure-or-a-deletion-fence-incident`,
  auth: `${RUNBOOK}#sign-in-oauth-provider-key-or-webhook-outage`,
  support: `${RUNBOOK}#support-triage-checklist`,
  owner: `${RUNBOOK}#what-still-needs-the-owner`,
} as const;

export type RunbookSection = (typeof RUNBOOK_SECTIONS)[keyof typeof RUNBOOK_SECTIONS];

/**
 * Proposed thresholds, not approved by the owner. The backup ones follow what the repository
 * already uses: the nightly copy at 03:23 UTC, the proposed RPO of 30 hours (Phase 8.2), and the
 * three days after which "Site watch" opens an issue.
 */
export const ALERT_THRESHOLDS = {
  /** `database.ms` in the health answer: how long the database took to answer. */
  databaseSlowMs: 1_000,
  databaseVerySlowMs: 5_000,
  /** How long the whole request for `/api/health` took, as the probe measured it. */
  responseSlowMs: 3_000,
  responseVerySlowMs: 10_000,
  /** Share of requests that failed with 5xx, 0 to 1, over the window the monitor uses. */
  errorRateWarn: 0.01,
  errorRatePage: 0.05,
  /** Share of probes that got a healthy answer, 0 to 1. */
  availabilityWarn: 0.995,
  availabilityPage: 0.99,
  /** A copy is dated by its UTC day, counted from 00:00 UTC of that day, as "Site watch" does. */
  backupWarnAfterMs: PROPOSED_TARGETS.rpoMs,
  backupPageAfterMs: SITE_WATCH_STALE_MS,
  nightlyCadenceMs: NIGHTLY_CADENCE_MS,
  newDatabaseDays: NEW_DATABASE_DAYS,
} as const;

export type Thresholds = { -readonly [K in keyof typeof ALERT_THRESHOLDS]: number };

/** What the operator knows about the close switch, which `/api/health` does not tell apart. */
export type Maintenance = "none" | "repair" | "restore";

export type AlertInput = {
  /** HTTP status of `/api/health`; null when the site could not be reached. */
  status: number | null;
  /** The parsed body, or the text when it was not JSON, or null when there was none. */
  body: unknown;
  /** How long the request took, when the caller measured it. */
  responseMs?: number | null;
  /** Share of requests answered with 5xx, 0 to 1, when a monitor counted them. */
  errorRate?: number | null;
  /** Share of probes that were healthy, 0 to 1, when a monitor counted them. */
  availability?: number | null;
  maintenance?: Maintenance;
  /** The `since` written down for this site; another date is another database. */
  expectedSince?: string | null;
  /** The version that should be live. */
  expectedVersion?: string | null;
  now: number;
  thresholds?: Partial<Thresholds>;
};

export type Alert = {
  id: string;
  severity: Severity;
  summary: string;
  runbook: RunbookSection;
};

export type AlertReport = {
  severity: Severity;
  alerts: Alert[];
  /** The known fields of the health answer, as far as they were there and of the right type. */
  health: {
    status: number | null;
    ok: boolean | null;
    version: string | null;
    commit: string | null;
    database: {
      source: string | null;
      reachable: boolean | null;
      ms: number | null;
      since: string | null;
    } | null;
    copies: { last: string | null } | null;
    closed: boolean;
  };
};

const CLOSED_TEXT = "Aperture is closed for a repair.";
const SOURCES = new Set(["neon", "pglite", "missing"]);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/;
const COMMIT = /^[0-9a-f]{7,40}$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const str = (v: unknown, shape: RegExp): string | null =>
  typeof v === "string" && shape.test(v) ? v : null;

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;

/** A problem in words, without anything that looks like a key, and short. */
function safeProblem(text: string): string {
  const flat = redactSecrets(text)
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > 200 ? `${flat.slice(0, 199)}…` : flat;
}

const hours = (ms: number) => {
  const h = ms / 3_600_000;
  return `${Number.isInteger(h) ? h : h.toFixed(1)} h`;
};

const percent = (share: number) => `${(share * 100).toFixed(share < 0.1 ? 2 : 1)}%`;

export function evaluateHealth(input: AlertInput): AlertReport {
  const t: Thresholds = { ...ALERT_THRESHOLDS, ...input.thresholds };
  const alerts: Alert[] = [];
  const add = (id: string, severity: Severity, summary: string, runbook: RunbookSection) =>
    alerts.push({ id, severity, summary, runbook });
  const maintenance = input.maintenance ?? "none";
  let copiesUnreadable = false;

  const health: AlertReport["health"] = {
    status: typeof input.status === "number" ? input.status : null,
    ok: null,
    version: null,
    commit: null,
    database: null,
    copies: null,
    closed: false,
  };

  if (input.status === null || input.status === undefined) {
    add("unreachable", "page", "The site did not answer at /api/health.", RUNBOOK_SECTIONS.health);
  } else {
    const body = input.body;
    if (!isRecord(body) || typeof body.ok !== "boolean") {
      add(
        "no-health-report",
        "page",
        `/api/health answered ${input.status} without a health report.`,
        RUNBOOK_SECTIONS.health,
      );
    } else {
      health.ok = body.ok;
      health.version = str(body.version, VERSION);
      health.commit = str(body.commit, COMMIT);
      const problems = Array.isArray(body.problems)
        ? body.problems.filter((p): p is string => typeof p === "string").map(safeProblem)
        : [];
      health.closed = problems.some((p) => p.startsWith(CLOSED_TEXT));

      if (isRecord(body.database)) {
        const d = body.database;
        health.database = {
          source: typeof d.source === "string" && SOURCES.has(d.source) ? d.source : null,
          reachable: typeof d.reachable === "boolean" ? d.reachable : null,
          ms: num(d.ms),
          since: str(d.since, ISO),
        };
      }
      if (isRecord(body.copies)) {
        const last = body.copies.last;
        health.copies = { last: last === null ? null : str(last, DAY) };
        copiesUnreadable = last !== null && health.copies.last === null;
      }

      if (health.closed) {
        if (maintenance === "restore")
          add(
            "closed-for-restore",
            "warn",
            "The site is closed, and the operator says it is closed for a copy to be put back.",
            RUNBOOK_SECTIONS.backup,
          );
        else if (maintenance === "repair")
          add(
            "closed-for-repair",
            "warn",
            "The site is closed, and the operator says it is closed for a repair.",
            RUNBOOK_SECTIONS.health,
          );
        else
          add(
            "closed-unexpected",
            "page",
            "The site says it is closed for a repair, and no planned close was given.",
            RUNBOOK_SECTIONS.health,
          );
      } else {
        if (maintenance !== "none")
          add(
            "maintenance-not-seen",
            "warn",
            "The operator says the site is closed, but /api/health does not say so.",
            maintenance === "restore" ? RUNBOOK_SECTIONS.backup : RUNBOOK_SECTIONS.health,
          );

        if (!body.ok || input.status >= 500) {
          const said = problems.filter((p) => p.length > 0);
          add(
            "unhealthy",
            "page",
            `/api/health answered ${input.status}: ${said.join(" ") || "the site is not healthy."}`,
            RUNBOOK_SECTIONS.health,
          );
        } else if (input.status !== 200) {
          add(
            "unexpected-status",
            "warn",
            `/api/health says it is well, but answered ${input.status}.`,
            RUNBOOK_SECTIONS.health,
          );
        }

        const db = health.database;
        if (body.ok && !db)
          add(
            "database-not-reported",
            "warn",
            "The health report says it is well but does not say anything about its database.",
            RUNBOOK_SECTIONS.health,
          );
        if (db?.source === "pglite")
          add(
            "database-in-memory",
            "page",
            "The site runs on a database in its own memory, so what people save is lost when it restarts.",
            RUNBOOK_SECTIONS.health,
          );
        if (db?.source === "missing" && body.ok)
          add(
            "database-missing",
            "page",
            "The site says it is well, but it was started without its database.",
            RUNBOOK_SECTIONS.health,
          );

        if (db?.since) {
          const since = Date.parse(db.since);
          if (input.expectedSince) {
            const expected = Date.parse(input.expectedSince);
            if (Number.isFinite(expected) && since !== expected)
              add(
                "database-changed",
                "page",
                `The database was first used on ${db.since}, not on ${new Date(expected).toISOString()}, the date written down for this site.`,
                RUNBOOK_SECTIONS.health,
              );
          } else if (input.now - since < t.newDatabaseDays * 24 * 3_600_000 && input.now >= since)
            add(
              "database-new",
              "warn",
              `The database was first used on ${db.since}, less than ${t.newDatabaseDays} days ago. If this site is older, it may have an empty new database.`,
              RUNBOOK_SECTIONS.health,
            );
        }

        if (db?.ms !== null && db?.ms !== undefined) {
          if (db.ms >= t.databaseVerySlowMs)
            add(
              "database-very-slow",
              "page",
              `The database answered in ${Math.round(db.ms)} ms.`,
              RUNBOOK_SECTIONS.health,
            );
          else if (db.ms >= t.databaseSlowMs)
            add(
              "database-slow",
              "warn",
              `The database answered in ${Math.round(db.ms)} ms.`,
              RUNBOOK_SECTIONS.health,
            );
        }
      }

      if (input.expectedVersion && health.version && health.version !== input.expectedVersion) {
        const expected = str(input.expectedVersion, VERSION);
        add(
          "version-differs",
          "warn",
          `The site runs ${health.version}${expected ? `, not ${expected}` : ", not the version expected"}.`,
          RUNBOOK_SECTIONS.health,
        );
      }

      // Copies: only where the site makes them. An old copy is no outage of the site itself.
      if (health.copies && !health.closed) {
        const last = health.copies.last;
        if (copiesUnreadable) {
          add(
            "backup-date-unreadable",
            "warn",
            "The day of the last nightly copy is not a date.",
            RUNBOOK_SECTIONS.backup,
          );
        } else if (last === null) {
          add(
            "backup-never",
            "warn",
            "The site makes nightly copies, and none was made in the last year.",
            RUNBOOK_SECTIONS.backup,
          );
        } else {
          const age = input.now - Date.parse(`${last}T00:00:00Z`);
          if (age < -24 * 3_600_000)
            add(
              "backup-date-future",
              "warn",
              `The last nightly copy is dated ${last}, which is in the future.`,
              RUNBOOK_SECTIONS.backup,
            );
          else if (age > t.backupPageAfterMs)
            add(
              "backup-stale",
              "page",
              `The last nightly copy is from ${last}, more than ${hours(t.backupPageAfterMs)} ago.`,
              RUNBOOK_SECTIONS.backup,
            );
          else if (age > t.backupWarnAfterMs)
            add(
              "backup-late",
              "warn",
              `The last nightly copy is from ${last}, more than ${hours(t.backupWarnAfterMs)} ago, past the proposed recovery point.`,
              RUNBOOK_SECTIONS.backup,
            );
        }
      }
    }
  }

  const responseMs = num(input.responseMs);
  if (responseMs !== null && input.status !== null) {
    if (responseMs >= t.responseVerySlowMs)
      add(
        "response-very-slow",
        "page",
        `/api/health took ${Math.round(responseMs)} ms to answer.`,
        RUNBOOK_SECTIONS.health,
      );
    else if (responseMs >= t.responseSlowMs)
      add(
        "response-slow",
        "warn",
        `/api/health took ${Math.round(responseMs)} ms to answer.`,
        RUNBOOK_SECTIONS.health,
      );
  }

  const errorRate = input.errorRate;
  if (typeof errorRate === "number" && Number.isFinite(errorRate)) {
    if (errorRate >= t.errorRatePage)
      add(
        "errors-high",
        "page",
        `${percent(errorRate)} of requests failed with a server error.`,
        RUNBOOK_SECTIONS.health,
      );
    else if (errorRate >= t.errorRateWarn)
      add(
        "errors-raised",
        "warn",
        `${percent(errorRate)} of requests failed with a server error.`,
        RUNBOOK_SECTIONS.health,
      );
  }

  const availability = input.availability;
  if (typeof availability === "number" && Number.isFinite(availability)) {
    if (availability <= t.availabilityPage)
      add(
        "availability-low",
        "page",
        `${percent(availability)} of probes were healthy.`,
        RUNBOOK_SECTIONS.health,
      );
    else if (availability <= t.availabilityWarn)
      add(
        "availability-reduced",
        "warn",
        `${percent(availability)} of probes were healthy.`,
        RUNBOOK_SECTIONS.health,
      );
  }

  const severity = alerts.reduce<Severity>(
    (worst, a) => (RANK[a.severity] > RANK[worst] ? a.severity : worst),
    "ok",
  );
  if (alerts.length === 0)
    alerts.push({
      id: "healthy",
      severity: "ok",
      summary: "The site is well, and nothing crossed a threshold.",
      runbook: RUNBOOK_SECTIONS.triage,
    });
  return { severity, alerts, health };
}

/** Whether a severity reaches the one that makes the probe exit 1. */
export function failsAt(severity: Severity, failOn: "page" | "warn"): boolean {
  return RANK[severity] >= RANK[failOn];
}
