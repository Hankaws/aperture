/**
 * What Aperture Bot leaves on GitHub for Aperture to read back. Every comment
 * the bot writes ends with one hidden line, `<!-- aperture-bot {…} -->`, that
 * says the same thing as the visible text in a form a page can trust: which
 * comment asked, the run, where the work is, and how it ended. The bot writes
 * it and the Bot page reads it, so both import this file.
 *
 * Pure, with no imports, so the bot's bundle and the browser both take it.
 */

export type BotState = "working" | "clear" | "red" | "stopped" | "no-change" | "declined" | "error";

export type BotPhase = "starting" | "planning" | "building" | "checking" | "fixing" | "publishing";

export type BotCheckRow = { status: string; label: string; detail: string };

export type BotSummary = {
  v: 1;
  state: BotState;
  /** The id of the comment that asked; 0 when a label or the schedule did. */
  asked: number;
  /**
   * What the bot did: a change (unset), Aperture Agent Check on a pull
   * request, a look over the repository on its schedule, an answer to a
   * question, or a review of a pull request; the last four change nothing.
   */
  kind?: "check" | "look" | "answer" | "review";
  /**
   * How the bot was asked, when it was not a comment: a push to a pull request
   * is a check; a tick is a suggestion ticked in one of the bot's replies; an
   * issue is a new issue it read unasked, and red a workflow red on the
   * default branch that it explained.
   */
  via?: "label" | "schedule" | "pull" | "tick" | "issue" | "red";
  /** Who asked, when it was not a comment: whoever added the label, pushed or ticked, or "schedule". */
  by?: string;
  /** What was asked, when it was not a comment. */
  task?: string;
  /** The Actions run, as a github.com URL. */
  run: string;
  /** While working: what the bot is doing. */
  phase?: BotPhase;
  /** While checking or fixing: which Agent Check round, of how many. */
  round?: number;
  rounds?: number;
  plan?: string[];
  checks?: BotCheckRow[];
  files?: string[];
  /** Where the change went, when it was published. */
  link?: { url: string; what: "pull" | "commit" };
  /** Where tests ran; null when they were not run. */
  tests?: string | null;
  usage?: string;
  error?: string;
  /** What the bot would suggest doing next, for the maintainer to send or not. */
  next?: string[];
  /**
   * The bot's signature on `next` for this thread, so a tick starts only a
   * suggestion this bot made: see the bot's `seal.ts`. Added as it posts.
   */
  sig?: string;
  /** A look-over's few sentences on how the repository stands. */
  note?: string;
  /** The project's skills the run followed, by path (`.aperture/skills/<name>.md` or `<name>/SKILL.md`). */
  skills?: string[];
  /** How the checks those skills name went on the change (`agent/skill-checks.ts`). */
  skillChecks?: BotSkillCheck[];
  /**
   * The rule in `.aperture/bot.json` that refused the run, when it changed
   * nothing for that reason. The Bot page shows it.
   */
  rule?: string;
  /**
   * The decision that stayed after the visible line was edited away: what was
   * asked, who started it, the commit, and whether it was allowed.
   */
  decision?: { action: string; initiator: string; sha: string; ok: boolean };
};

export type BotSkillCheck = {
  skill: string;
  script: string;
  status: "passed" | "failed" | "not_run";
};

const OPEN = "<!-- aperture-bot ";
const CLOSE = " -->";

const LIMITS = {
  plan: 7,
  checks: 30,
  files: 100,
  text: 300,
  error: 1_000,
  next: 5,
  skills: 10,
  name: 80,
};

/** A skill's or a script's name: short, and no more than a name may hold. */
const NAME = /^[A-Za-z0-9][\w:.@/-]*$/;
/** A skill's file, as `workspace/skills.ts` finds them. */
const SKILL_PATH = /^\.aperture\/skills\/(?:[^/<>"`]+\.md|[^/<>"`]+\/SKILL\.md)$/i;
const SKILL_STATUS = new Set(["passed", "failed", "not_run"]);

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

/** The summary kept to a size a comment can always carry. */
function bounded(summary: BotSummary): BotSummary {
  return {
    ...summary,
    plan: summary.plan?.slice(0, LIMITS.plan).map((step) => clip(step, LIMITS.text)),
    checks: summary.checks?.slice(0, LIMITS.checks).map((row) => ({
      status: row.status,
      label: clip(row.label, LIMITS.text),
      detail: clip(row.detail, LIMITS.text),
    })),
    files: summary.files?.slice(0, LIMITS.files),
    next: summary.next?.slice(0, LIMITS.next).map((task) => clip(task, LIMITS.text)),
    task: summary.task === undefined ? undefined : clip(summary.task, LIMITS.error),
    error: summary.error === undefined ? undefined : clip(summary.error, LIMITS.error),
    note: summary.note === undefined ? undefined : clip(summary.note, LIMITS.error),
    skills: summary.skills?.filter((path) => path.length <= LIMITS.text).slice(0, LIMITS.skills),
    skillChecks: summary.skillChecks?.slice(0, LIMITS.skills).map((c) => ({
      skill: clip(c.skill, LIMITS.name),
      script: clip(c.script, LIMITS.name),
      status: c.status,
    })),
    rule: summary.rule?.trim() ? clip(summary.rule.trim(), LIMITS.text) : undefined,
    decision: boundDecision(summary.decision),
  };
}

const DECISION_ACTIONS = new Set([
  "reply",
  "open-pr",
  "push",
  "fix-red",
  "do-brief",
  "comment",
  "slack",
  "sandbox",
]);
const DECISION_WHO = new Set(["person", "tick", "schedule", "always-allow"]);

function boundDecision(decision: BotSummary["decision"]): BotSummary["decision"] | undefined {
  if (!decision) return undefined;
  if (!DECISION_ACTIONS.has(decision.action) || !DECISION_WHO.has(decision.initiator))
    return undefined;
  if (typeof decision.ok !== "boolean") return undefined;
  const sha = decision.sha.trim().slice(0, 40);
  if (!/^[0-9a-f]{7,40}$|^unknown$/i.test(sha)) return undefined;
  return { action: decision.action, initiator: decision.initiator, sha, ok: decision.ok };
}

/**
 * The hidden line. `<` and `>` are written as JSON escapes, so nothing in the
 * text can end the HTML comment early.
 */
export function summaryMarker(summary: BotSummary): string {
  const json = JSON.stringify(bounded(summary)).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
  return `${OPEN}${json}${CLOSE}`;
}

const STATES = new Set<string>([
  "working",
  "clear",
  "red",
  "stopped",
  "no-change",
  "declined",
  "error",
]);

function isString(value: unknown): value is string {
  return typeof value === "string";
}

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter(isString) : undefined;

/**
 * The summary a comment carries, or null when it has none. Comments are
 * written by anyone who can comment, so every field is checked, and only a
 * github.com link is kept.
 */
export function readSummary(body: string): BotSummary | null {
  const start = body.lastIndexOf(OPEN);
  if (start < 0) return null;
  const end = body.indexOf(CLOSE, start + OPEN.length);
  if (end < 0) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(body.slice(start + OPEN.length, end));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.state !== "string" || !STATES.has(r.state)) return null;
  if (typeof r.asked !== "number" || !Number.isSafeInteger(r.asked)) return null;
  const out: BotSummary = {
    v: 1,
    state: r.state as BotState,
    asked: r.asked,
    run: isGithubUrl(r.run) ? r.run : "",
  };
  if (r.kind === "check" || r.kind === "look" || r.kind === "answer" || r.kind === "review")
    out.kind = r.kind;
  if (
    r.via === "label" ||
    r.via === "schedule" ||
    r.via === "pull" ||
    r.via === "tick" ||
    r.via === "issue" ||
    r.via === "red"
  )
    out.via = r.via;
  if (typeof r.by === "string") out.by = r.by.slice(0, 100);
  if (typeof r.task === "string") out.task = r.task;
  if (typeof r.phase === "string" && r.phase in PHASE_TEXT) out.phase = r.phase as BotPhase;
  if (typeof r.round === "number") out.round = r.round;
  if (typeof r.rounds === "number") out.rounds = r.rounds;
  out.plan = strings(r.plan);
  out.files = strings(r.files);
  const next = strings(r.next)
    ?.slice(0, LIMITS.next)
    .map((task) => clip(task, LIMITS.text));
  if (next?.length) out.next = next;
  if (typeof r.sig === "string" && /^[0-9a-f]{32}$/.test(r.sig)) out.sig = r.sig;
  if (Array.isArray(r.checks))
    out.checks = r.checks.flatMap((row) => {
      const c = row as Record<string, unknown>;
      return typeof c?.status === "string" &&
        typeof c.label === "string" &&
        typeof c.detail === "string"
        ? [{ status: c.status, label: c.label, detail: c.detail }]
        : [];
    });
  const link = r.link as Record<string, unknown> | undefined;
  if (link && isGithubUrl(link.url) && (link.what === "pull" || link.what === "commit"))
    out.link = { url: link.url, what: link.what };
  if (typeof r.tests === "string" || r.tests === null) out.tests = r.tests;
  if (typeof r.usage === "string") out.usage = r.usage;
  if (typeof r.error === "string") out.error = r.error;
  if (typeof r.note === "string" && r.note.trim()) out.note = clip(r.note, LIMITS.error);
  const skills = strings(r.skills)
    ?.filter((path) => path.length <= LIMITS.text && SKILL_PATH.test(path))
    .slice(0, LIMITS.skills);
  if (skills?.length) out.skills = skills;
  if (Array.isArray(r.skillChecks)) {
    const checks = r.skillChecks.flatMap((row) => {
      const c = row as Record<string, unknown>;
      return typeof c?.skill === "string" &&
        typeof c.script === "string" &&
        typeof c.status === "string" &&
        NAME.test(c.skill) &&
        NAME.test(c.script) &&
        c.skill.length <= LIMITS.name &&
        c.script.length <= LIMITS.name &&
        SKILL_STATUS.has(c.status)
        ? [{ skill: c.skill, script: c.script, status: c.status as BotSkillCheck["status"] }]
        : [];
    });
    if (checks.length) out.skillChecks = checks.slice(0, LIMITS.skills);
  }
  if (typeof r.rule === "string" && r.rule.trim()) out.rule = clip(r.rule.trim(), LIMITS.text);
  const decision = boundDecision(readDecision(r.decision));
  if (decision) out.decision = decision;
  return out;
}

function readDecision(value: unknown): BotSummary["decision"] | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const row = value as Record<string, unknown>;
  if (
    typeof row.action !== "string" ||
    typeof row.initiator !== "string" ||
    typeof row.sha !== "string"
  )
    return undefined;
  if (typeof row.ok !== "boolean") return undefined;
  return { action: row.action, initiator: row.initiator, sha: row.sha, ok: row.ok };
}

function isGithubUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "github.com";
  } catch {
    return false;
  }
}

/** What the bot is doing, in a few words. */
export const PHASE_TEXT: Record<BotPhase, string> = {
  starting: "Reading the thread and setting up",
  planning: "Planning the change",
  building: "Making the change",
  checking: "Running Aperture Agent Check",
  fixing: "Fixing what Agent Check found",
  publishing: "Agent Check is clear: publishing",
};

/** The phase as a line, with the round when there is one. */
export function phaseLine(summary: Pick<BotSummary, "phase" | "round" | "rounds">): string {
  const text = PHASE_TEXT[summary.phase ?? "starting"];
  const round =
    (summary.phase === "checking" || summary.phase === "fixing") && summary.round
      ? ` (round ${summary.round}${summary.rounds ? ` of ${summary.rounds}` : ""})`
      : "";
  return `${text}${round}.`;
}

/** The diff a reply shows in its "The change I did not push" block, if it has one. */
export function unpushedDiff(body: string): string | null {
  // The fence is longer than any in the diff: what closes it is one like it, on a line of its own.
  const match =
    /<summary>The change I did not push<\/summary>\s*(`{3,})diff\n([\s\S]*?)\n\1(?:\s|$)/.exec(
      body,
    );
  return match ? match[2]! : null;
}
