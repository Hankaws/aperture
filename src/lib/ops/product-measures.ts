/**
 * Phase 8.8: a design for privacy-appropriate product measures, and an offline check of it.
 *
 * DESIGN ONLY. NO COLLECTION IS ENABLED OR WIRED. COLLECTION WAITS FOR OWNER APPROVAL.
 *
 * This module holds the proposed measure catalog (check detection, false positives, completion,
 * latency and reliability), the list of things that must never be collected, and pure functions
 * that check a catalog or a proposed aggregate cell against the privacy rules:
 *
 * - collection stays off unless it is turned on AND the owner approved it, recorded as exactly true;
 * - only the catalog's own fields, with values from closed lists, are allowed (no free text);
 * - forbidden field names (code, prompt, diff, path, repo, email, ip, user id, cookie, token, ...)
 *   are refused wherever they appear;
 * - values that look like an email, an IP address, a URL, a repository, a file path, a token or a
 *   fingerprint are refused;
 * - a day is a UTC day, and a cell with fewer than k = 10 events is refused unless it is suppressed.
 *
 * Everything here is pure. It reads only what it is given, stores nothing, sends nothing, and
 * imports nothing that could. docs/phase-8-product-measures.md.
 */

/** Collection is off by default, and stays off until the owner explicitly approves it. */
export const COLLECTION_ENABLED_DEFAULT = false;

/** The smallest cell that may be kept: cells with fewer events are suppressed. */
export const MIN_CELL_COUNT = 10;

/** How long a daily aggregate would be kept, if the owner approves collection at all. */
export const RETENTION_DAYS = 90;

export type MeasureFamily =
  "check_detection" | "false_positives" | "completion" | "latency" | "reliability";

export const MEASURE_FAMILIES: readonly MeasureFamily[] = [
  "check_detection",
  "false_positives",
  "completion",
  "latency",
  "reliability",
];

export type ProposedMeasure = {
  id: string;
  family: MeasureFamily;
  /** What is counted, in one sentence. */
  counts: string;
  /** Where the count would come from, if collection were ever approved. */
  comesFrom: string;
  /** Closed lists of allowed values for each dimension. Every dimension is optional on a cell. */
  dimensions: Readonly<Record<string, readonly string[]>>;
};

export const SURFACES = ["editor", "bot", "cli", "action", "mcp"] as const;

export const CHECK_CATEGORIES = [
  "skipped_tests",
  "broken_tests",
  "fake_passes",
  "typecheck",
  "lint",
  "other",
] as const;

export const CHECK_OUTCOMES = ["pass", "fail", "error"] as const;

export const LATENCY_BUCKETS = ["lt_250ms", "250ms_1s", "1s_5s", "5s_30s", "gt_30s"] as const;

export const PROPOSED_MEASURES: readonly ProposedMeasure[] = [
  {
    id: "check_runs",
    family: "check_detection",
    counts: "Agent Check runs, by surface and outcome.",
    comesFrom: "The check itself, counting one run as one, with nothing about what was checked.",
    dimensions: { surface: SURFACES, outcome: CHECK_OUTCOMES },
  },
  {
    id: "check_findings",
    family: "check_detection",
    counts: "Findings Agent Check reported, by rule category.",
    comesFrom: "The category of each finding only, never the finding's text, file or line.",
    dimensions: { surface: SURFACES, category: CHECK_CATEGORIES },
  },
  {
    id: "finding_disputes",
    family: "false_positives",
    counts: "Findings a person explicitly marked as wrong, by rule category.",
    comesFrom: "An explicit dispute, if one is ever added. No such control exists today.",
    dimensions: { surface: SURFACES, category: CHECK_CATEGORIES },
  },
  {
    id: "benchmark_false_positives",
    family: "false_positives",
    counts: "Staged cases in the offline benchmark corpus that Agent Check judged wrongly.",
    comesFrom: "The offline /benchmark corpus, run locally. No live feedback is needed.",
    dimensions: { category: CHECK_CATEGORIES },
  },
  {
    id: "task_outcomes",
    family: "completion",
    counts: "Tasks or sessions that completed, were cancelled, or errored, by surface.",
    comesFrom: "The end state of a task only, never the prompt, the answer or the files.",
    dimensions: {
      surface: ["editor", "bot", "cli", "action"],
      outcome: ["completed", "cancelled", "errored"],
    },
  },
  {
    id: "check_latency",
    family: "latency",
    counts: "Agent Check runs, by how long they took, in coarse buckets.",
    comesFrom: "The run's own duration, rounded into a bucket.",
    dimensions: { surface: SURFACES, bucket: LATENCY_BUCKETS },
  },
  {
    id: "operation_latency",
    family: "latency",
    counts: "Key operations (a send, a check, a save), by kind and coarse duration bucket.",
    comesFrom: "The operation's own duration, rounded into a bucket.",
    dimensions: {
      operation: ["send", "check", "save", "preview"],
      bucket: LATENCY_BUCKETS,
    },
  },
  {
    id: "reliability_events",
    family: "reliability",
    counts: "Server errors, degraded health answers and failed background jobs, by kind.",
    comesFrom: "Server-side counters that already exist for health and jobs, summed by day.",
    dimensions: {
      kind: ["http_5xx", "degraded_health", "job_failure"],
      surface: ["editor", "bot", "cli", "action"],
    },
  },
  {
    id: "reliability_recoveries",
    family: "reliability",
    counts: "Failures that were followed by a healthy state, so a recovery rate can be read.",
    comesFrom: "Health checks and job retries, summed by day.",
    dimensions: { kind: ["degraded_health", "job_failure"] },
  },
];

/** Things that must never be collected, whatever the owner later decides about the measures. */
export const NEVER_COLLECT: readonly string[] = [
  "source code",
  "diffs",
  "prompts",
  "AI responses",
  "file paths and file names",
  "repository names and URLs",
  "commit messages",
  "email addresses",
  "usernames",
  "user or account IDs",
  "raw IP addresses",
  "device fingerprints",
  "third-party analytics scripts or cookies",
];

/** What the owner must decide, in writing, before any collection code is written or turned on. */
export const OWNER_APPROVAL_CHECKLIST: readonly { id: string; question: string }[] = [
  { id: "measures", question: "Which of the proposed measures, if any, to keep." },
  {
    id: "where",
    question:
      "Whether each kept measure is opt-in, local-only (shown to the person, never sent), or a server-side aggregate.",
  },
  { id: "retention", question: "How long daily aggregates are kept (90 days is proposed)." },
  {
    id: "threshold",
    question: "The smallest cell that may be shown or kept (k = 10 is proposed).",
  },
  {
    id: "privacy_page",
    question:
      "The wording added to the privacy page, which must be published before any collection starts.",
  },
  {
    id: "opt_out",
    question:
      "That Do Not Track and Global Privacy Control keep being honoured, as the existing counts do.",
  },
];

/**
 * Field names that are refused wherever they appear, compared after lower-casing and dropping
 * everything but letters and digits, so "user_id", "userId" and "User-ID" are all caught.
 */
export const FORBIDDEN_FIELD_PATTERNS: readonly RegExp[] = [
  /code/,
  /source/,
  /diff/,
  /patch/,
  /prompt/,
  /message/,
  /response/,
  /answer/,
  /output/,
  /completion$/,
  /content/,
  /text/,
  /body/,
  /snippet/,
  /path/,
  /file/,
  /dir/,
  /repo/,
  /branch/,
  /commit/,
  /sha$/,
  /url/,
  /uri/,
  /href/,
  /email/,
  /mail/,
  /user/,
  /account/,
  /owner/,
  /login/,
  /name/,
  /handle/,
  /^ip/,
  /ipaddress/,
  /addr/,
  /host/,
  /device/,
  /fingerprint/,
  /agent$/,
  /useragent/,
  /cookie/,
  /session/,
  /token/,
  /secret/,
  /key$/,
  /password/,
  /credential/,
  /auth/,
  /location/,
  /geo/,
  /country/,
  /referrer/,
  /query/,
  /note/,
  /comment/,
  /reason/,
  /detail/,
  /label/,
  /title/,
  /description/,
];

/** The only fields a proposed aggregate cell may have. */
export const CELL_FIELDS = ["measure", "day", "dimensions", "count", "suppressed"] as const;

export type ViolationCode =
  | "collection_without_approval"
  | "catalog_shape"
  | "missing_family"
  | "duplicate_measure"
  | "unknown_family"
  | "forbidden_field"
  | "unknown_field"
  | "unknown_measure"
  | "unknown_dimension"
  | "value_not_allowed"
  | "free_text"
  | "sensitive_value"
  | "bad_day"
  | "bad_count"
  | "below_threshold"
  | "bad_shape";

export type Violation = { code: ViolationCode; where: string; message: string };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Whether a field name is on the forbidden list. */
export function isForbiddenField(key: string): boolean {
  const normalized = normalizeKey(key);
  return FORBIDDEN_FIELD_PATTERNS.some((pattern) => pattern.test(normalized));
}

const SENSITIVE_VALUES: readonly { what: string; pattern: RegExp }[] = [
  { what: "an email address", pattern: /[^\s@]+@[^\s@]+\.[^\s@]+/ },
  { what: "an IP address", pattern: /\b\d{1,3}(\.\d{1,3}){3}\b/ },
  { what: "an IP address", pattern: /(^|[^0-9a-z])([0-9a-f]{0,4}:){2,}[0-9a-f]{0,4}/i },
  { what: "a URL", pattern: /[a-z][a-z0-9+.-]*:\/\//i },
  { what: "a URL or repository", pattern: /\b(www\.|github\.com|gitlab\.com|bitbucket\.org)/i },
  { what: "a repository name", pattern: /^[\w.-]+\/[\w.-]+$/ },
  { what: "a file path", pattern: /[\\/]|\.[a-z]{1,5}$/i },
  {
    what: "a token or key",
    pattern: /\b(gh[pousr]_|github_pat_|sk-|xai-|xox[abp]-|AKIA)[A-Za-z0-9_-]*/,
  },
  { what: "a fingerprint or hash", pattern: /^[0-9a-f]{16,}$/i },
];

/** What a string value looks like, if it looks like something that must never be collected. */
export function sensitiveValueKind(value: string): string | null {
  for (const { what, pattern } of SENSITIVE_VALUES) if (pattern.test(value)) return what;
  return null;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Whether a value is a real calendar day written as YYYY-MM-DD (a UTC day bucket). */
export function isUtcDay(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const match = DAY.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** Walks every key of a nested value and reports forbidden field names. */
function findForbiddenKeys(value: unknown, where: string, out: Violation[], depth = 0): void {
  if (depth > 8) return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => findForbiddenKeys(item, `${where}[${i}]`, out, depth + 1));
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (isForbiddenField(key))
      out.push({
        code: "forbidden_field",
        where: `${where}.${key}`,
        message: `The field "${key}" is on the never-collect list.`,
      });
    findForbiddenKeys(child, `${where}.${key}`, out, depth + 1);
  }
}

/** Walks every string of a nested value and reports ones that look sensitive. */
function findSensitiveValues(value: unknown, where: string, out: Violation[], depth = 0): void {
  if (depth > 8) return;
  if (typeof value === "string") {
    const kind = sensitiveValueKind(value);
    if (kind)
      out.push({
        code: "sensitive_value",
        where,
        message: `The value looks like ${kind}, which must never be collected.`,
      });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => findSensitiveValues(item, `${where}[${i}]`, out, depth + 1));
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value))
    findSensitiveValues(child, `${where}.${key}`, out, depth + 1);
}

const ID = /^[a-z][a-z0-9_]{0,39}$/;
const DIMENSION_VALUE = /^[a-z0-9][a-z0-9_]{0,31}$/;

/** Checks a proposed catalog: shape, families, ids, and closed dimension lists without free text. */
export function validateMeasureCatalog(catalog: unknown): Violation[] {
  const out: Violation[] = [];
  if (!Array.isArray(catalog)) {
    return [{ code: "catalog_shape", where: "catalog", message: "The catalog is not a list." }];
  }
  findForbiddenKeys(catalog, "catalog", out);
  const seen = new Set<string>();
  const families = new Set<string>();
  catalog.forEach((measure: unknown, index) => {
    const where = `catalog[${index}]`;
    if (!isObject(measure)) {
      out.push({ code: "catalog_shape", where, message: "The measure is not an object." });
      return;
    }
    for (const key of Object.keys(measure)) {
      if (
        !["id", "family", "counts", "comesFrom", "dimensions"].includes(key) &&
        !isForbiddenField(key)
      )
        out.push({
          code: "unknown_field",
          where: `${where}.${key}`,
          message: `The measure has a field "${key}" that a measure does not have.`,
        });
    }
    const { id, family, dimensions } = measure;
    if (typeof id !== "string" || !ID.test(id))
      out.push({
        code: "catalog_shape",
        where: `${where}.id`,
        message: "The id is not a short identifier.",
      });
    else if (seen.has(id))
      out.push({
        code: "duplicate_measure",
        where: `${where}.id`,
        message: `The id "${id}" is used twice.`,
      });
    else seen.add(id);
    if (typeof family !== "string" || !(MEASURE_FAMILIES as readonly string[]).includes(family))
      out.push({
        code: "unknown_family",
        where: `${where}.family`,
        message: "The family is not one of the five.",
      });
    else families.add(family);
    if (typeof measure.counts !== "string" || typeof measure.comesFrom !== "string")
      out.push({
        code: "catalog_shape",
        where,
        message: "The measure needs counts and comesFrom as text.",
      });
    if (!isObject(dimensions)) {
      out.push({
        code: "catalog_shape",
        where: `${where}.dimensions`,
        message: "dimensions is not an object.",
      });
      return;
    }
    for (const [name, values] of Object.entries(dimensions)) {
      const at = `${where}.dimensions.${name}`;
      if (!DIMENSION_VALUE.test(name))
        out.push({
          code: "catalog_shape",
          where: at,
          message: "The dimension name is not a short identifier.",
        });
      if (!Array.isArray(values) || values.length === 0) {
        out.push({
          code: "free_text",
          where: at,
          message: "The dimension has no closed list of values, so it could hold free text.",
        });
        continue;
      }
      if (values.length > 20)
        out.push({
          code: "free_text",
          where: at,
          message: "The dimension allows more than 20 values, which is too many to be coarse.",
        });
      for (const value of values) {
        if (typeof value !== "string" || !DIMENSION_VALUE.test(value)) {
          out.push({
            code: "free_text",
            where: at,
            message: "A dimension value is not a short identifier from a closed list.",
          });
          continue;
        }
        const kind = sensitiveValueKind(value);
        if (kind)
          out.push({
            code: "sensitive_value",
            where: at,
            message: `A dimension value looks like ${kind}.`,
          });
      }
    }
  });
  for (const family of MEASURE_FAMILIES)
    if (!families.has(family))
      out.push({
        code: "missing_family",
        where: "catalog",
        message: `No measure is in the family "${family}".`,
      });
  return out;
}

export type EventOptions = {
  catalog?: readonly ProposedMeasure[];
  /** The smallest kept cell. Defaults to MIN_CELL_COUNT, and can never be set lower. */
  minCellCount?: number;
};

/**
 * Checks one proposed aggregate cell. Fails closed: anything not explicitly allowed is refused.
 */
export function validateMeasureEvent(event: unknown, options: EventOptions = {}): Violation[] {
  const catalog = options.catalog ?? PROPOSED_MEASURES;
  const minCell = Math.max(MIN_CELL_COUNT, options.minCellCount ?? MIN_CELL_COUNT);
  const out: Violation[] = [];
  if (!isObject(event))
    return [{ code: "bad_shape", where: "event", message: "The cell is not an object." }];

  findForbiddenKeys(event, "event", out);
  findSensitiveValues(event, "event", out);

  for (const key of Object.keys(event)) {
    if (!(CELL_FIELDS as readonly string[]).includes(key) && !isForbiddenField(key))
      out.push({
        code: "unknown_field",
        where: `event.${key}`,
        message: `The field "${key}" is not one a cell may have.`,
      });
  }

  const measure =
    typeof event.measure === "string" ? catalog.find((m) => m.id === event.measure) : undefined;
  if (!measure)
    out.push({
      code: "unknown_measure",
      where: "event.measure",
      message: "The measure is not in the catalog.",
    });

  if (!isUtcDay(event.day))
    out.push({
      code: "bad_day",
      where: "event.day",
      message: "The day is not a UTC day written as YYYY-MM-DD.",
    });

  if (event.dimensions !== undefined) {
    if (!isObject(event.dimensions))
      out.push({
        code: "bad_shape",
        where: "event.dimensions",
        message: "dimensions is not an object.",
      });
    else
      for (const [name, value] of Object.entries(event.dimensions)) {
        const at = `event.dimensions.${name}`;
        const allowed = measure?.dimensions[name];
        if (measure && !allowed) {
          if (!isForbiddenField(name))
            out.push({
              code: "unknown_dimension",
              where: at,
              message: `The measure has no dimension "${name}".`,
            });
          continue;
        }
        if (typeof value !== "string") {
          out.push({
            code: "free_text",
            where: at,
            message: "The dimension value is not a single value from its list.",
          });
          continue;
        }
        if (allowed && !allowed.includes(value) && !sensitiveValueKind(value))
          out.push({
            code: value.length > 32 || /\s/.test(value) ? "free_text" : "value_not_allowed",
            where: at,
            message: `The value is not in the closed list for "${name}".`,
          });
      }
  }

  const suppressed = event.suppressed === true;
  if (event.suppressed !== undefined && typeof event.suppressed !== "boolean")
    out.push({
      code: "bad_shape",
      where: "event.suppressed",
      message: "suppressed is not true or false.",
    });

  if (suppressed) {
    if (event.count !== undefined)
      out.push({
        code: "below_threshold",
        where: "event.count",
        message: "A suppressed cell must not carry its count.",
      });
  } else if (typeof event.count !== "number" || !Number.isInteger(event.count) || event.count < 0) {
    out.push({
      code: "bad_count",
      where: "event.count",
      message: "The count is not a whole number of zero or more.",
    });
  } else if (event.count > 0 && event.count < minCell) {
    out.push({
      code: "below_threshold",
      where: "event.count",
      message: `The cell has fewer than ${minCell} events and is not suppressed.`,
    });
  }
  return out;
}

export type DesignInput = {
  catalog?: unknown;
  /** Whether collection would be on. Defaults to COLLECTION_ENABLED_DEFAULT. */
  collectionEnabled?: unknown;
  /** The owner's explicit approval. Counts only when exactly true. */
  ownerApproved?: unknown;
  /** Proposed aggregate cells to check, if any. */
  events?: unknown;
};

export type DesignReport = {
  status: "passed" | "failed";
  designOnly: true;
  collectionEnabled: boolean;
  ownerApproved: boolean;
  minCellCount: number;
  retentionDays: number;
  families: MeasureFamily[];
  measures: { id: string; family: string }[];
  eventsChecked: number;
  violations: Violation[];
};

/** Checks the design as a whole: collection off unless approved, the catalog, and any cells. */
export function evaluateMeasuresDesign(input: DesignInput = {}): DesignReport {
  const catalog = input.catalog ?? PROPOSED_MEASURES;
  const collectionEnabled =
    input.collectionEnabled === undefined
      ? COLLECTION_ENABLED_DEFAULT
      : input.collectionEnabled !== false;
  const ownerApproved = input.ownerApproved === true;
  const violations: Violation[] = [];

  if (collectionEnabled && !ownerApproved)
    violations.push({
      code: "collection_without_approval",
      where: "collection",
      message: "Collection is on without the owner's explicit approval.",
    });

  violations.push(...validateMeasureCatalog(catalog));

  let eventsChecked = 0;
  if (input.events !== undefined) {
    if (!Array.isArray(input.events))
      violations.push({ code: "bad_shape", where: "events", message: "events is not a list." });
    else {
      const known = Array.isArray(catalog)
        ? (catalog.filter(isObject) as unknown as ProposedMeasure[])
        : PROPOSED_MEASURES;
      input.events.forEach((event, i) => {
        eventsChecked += 1;
        for (const v of validateMeasureEvent(event, { catalog: known }))
          violations.push({ ...v, where: `events[${i}].${v.where}` });
      });
    }
  }

  const measures = Array.isArray(catalog)
    ? catalog
        .filter(isObject)
        .map((m) => ({ id: String(m.id ?? ""), family: String(m.family ?? "") }))
    : [];
  return {
    status: violations.length === 0 ? "passed" : "failed",
    designOnly: true,
    collectionEnabled,
    ownerApproved,
    minCellCount: MIN_CELL_COUNT,
    retentionDays: RETENTION_DAYS,
    families: [...MEASURE_FAMILIES],
    measures,
    eventsChecked,
    violations,
  };
}

export function formatMeasuresDesign(report: DesignReport): string {
  const lines = [
    "Phase 8.8 product measures: DESIGN ONLY. No collection is enabled or wired.",
    `Collection enabled: ${report.collectionEnabled ? "yes" : "no"} (default: off)`,
    `Owner approval recorded: ${report.ownerApproved ? "yes" : "no"}`,
    `Smallest kept cell: k = ${report.minCellCount}. Retention: ${report.retentionDays} days.`,
    `Measures: ${report.measures.length} across ${report.families.length} families (${report.families.join(", ")}).`,
    `Cells checked: ${report.eventsChecked}.`,
  ];
  if (report.status === "passed")
    lines.push("Passed: the design meets every privacy rule checked here.");
  else {
    lines.push(`Failed: ${report.violations.length} violation(s).`);
    for (const v of report.violations) lines.push(`- [${v.code}] ${v.where}: ${v.message}`);
  }
  return lines.join("\n") + "\n";
}
