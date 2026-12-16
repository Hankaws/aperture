/**
 * What Aperture Bot may do, in `.aperture/bot.json`, next to the project's
 * checks. A skill is instructions: this file is the only place a permission
 * lives, and it is read from the default branch before a pull request is
 * checked out, so a pull request cannot loosen it to get a commit onto itself.
 *
 *   {
 *     "deny": [
 *       { "action": "push", "initiator": "tick", "why": "A tick does not push while a pull request waits." }
 *     ],
 *     "allow": [
 *       { "action": "open-pr", "initiator": "person", "why": "A person may open a pull request." }
 *     ]
 *   }
 *
 * Deny is read first. A missing file is the built-in default (today's writes,
 * plus no push onto a pull request except by a person's comment). A file that
 * is empty, unreadable or not valid JSON refuses every write and still allows
 * a reply, so the bot can say why. Pure apart from `loadBotPolicy`, which
 * reads that one path and nothing under `.aperture/skills/`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export const BOT_POLICY_PATH = ".aperture/bot.json";

export type Initiator = "person" | "tick" | "schedule" | "always-allow";
export type BotAction =
  | "reply"
  | "open-pr"
  | "push"
  | "fix-red"
  | "do-brief"
  | "comment"
  | "slack"
  | "sandbox";

export type PolicyRule = {
  action: BotAction | "*";
  initiator: Initiator | "*";
  why: string;
};

export type BotPolicy = {
  deny: PolicyRule[];
  allow: PolicyRule[];
  /** Set when the file is present but cannot be trusted: every write is refused. */
  error: string | null;
  source: "default" | "file" | "broken";
};

export type Decision = { ok: true; rule: string } | { ok: false; rule: string };

const ACTIONS = new Set<string>([
  "reply",
  "open-pr",
  "push",
  "fix-red",
  "do-brief",
  "comment",
  "slack",
  "sandbox",
  "*",
]);
const INITIATORS = new Set<string>(["person", "tick", "schedule", "always-allow", "*"]);
const MAX_RULES = 40;
const MAX_WHY = 300;
const MAX_FILE = 64_000;

const WHEEL = {
  pushSchedule: "A schedule does not push to a pull request while it waits for review.",
  pushUnasked:
    "Work started without a tick does not push to a pull request while it waits for review.",
  pushTick:
    "A tick does not push to a pull request while it waits for review. Comment on that pull request to ask for another commit.",
  briefSchedule:
    "A schedule does not do the daily brief's idea. That takes always-allow: brief, or a tick.",
  briefPerson:
    "Only always-allow: brief starts the daily brief's idea on its own. A person ticks a suggestion, or comments the task.",
  briefTick:
    "A tick opens a pull request for a suggestion. It does not start the daily brief's idea on its own.",
  redSchedule:
    "A schedule does not fix a red run at once. Nightly fix-ci opens a pull request; fixing a red run at once takes always-allow: red, and a rule that allows it.",
} as const;

function rule(
  action: PolicyRule["action"],
  initiator: PolicyRule["initiator"],
  why: string,
): PolicyRule {
  return { action, initiator, why };
}

/** No file: today's writes, and no push onto a waiting pull request except by a person. */
export function defaultPolicy(): BotPolicy {
  return {
    deny: [
      rule("push", "schedule", WHEEL.pushSchedule),
      rule("push", "always-allow", WHEEL.pushUnasked),
      rule("push", "tick", WHEEL.pushTick),
      rule("do-brief", "schedule", WHEEL.briefSchedule),
      rule("do-brief", "person", WHEEL.briefPerson),
      rule("do-brief", "tick", WHEEL.briefTick),
      rule("fix-red", "schedule", WHEEL.redSchedule),
    ],
    allow: [
      rule("reply", "*", "A reply is always allowed."),
      rule("open-pr", "person", "A person may open a pull request."),
      rule("open-pr", "tick", "A tick may open a pull request."),
      rule("open-pr", "schedule", "A schedule may open a pull request."),
      rule("open-pr", "always-allow", "Work started without a tick may open a pull request."),
      rule("push", "person", "A person's comment may push to a pull request."),
      rule("fix-red", "always-allow", "always-allow: red may fix a red run, as a new pull request."),
      rule("do-brief", "always-allow", "always-allow: brief may do the daily brief's first idea."),
      rule("comment", "*", "A comment on the pull request is allowed."),
      rule("slack", "*", "A Slack message is allowed."),
      rule("sandbox", "*", "A sandbox run is allowed."),
    ],
    error: null,
    source: "default",
  };
}

function broken(error: string): BotPolicy {
  return { deny: [], allow: [], error, source: "broken" };
}

function parseList(value: unknown, kind: "deny" | "allow"): PolicyRule[] | string {
  if (value === undefined) return [];
  if (!Array.isArray(value)) return `${BOT_POLICY_PATH}: "${kind}" must be a list.`;
  if (value.length > MAX_RULES)
    return `${BOT_POLICY_PATH} has more than ${MAX_RULES} ${kind} rules.`;
  const rules: PolicyRule[] = [];
  for (let i = 0; i < value.length; i++) {
    const entry = value[i];
    const where = `${kind} rule ${i + 1}`;
    if (typeof entry !== "object" || entry === null || Array.isArray(entry))
      return `${BOT_POLICY_PATH}: ${where} must be an object.`;
    const item = entry as Record<string, unknown>;
    if (typeof item.action !== "string" || !ACTIONS.has(item.action)) {
      const named = typeof item.action === "string" ? ` ("${item.action.trim().slice(0, 40)}")` : "";
      return `${BOT_POLICY_PATH}: ${where} has an action this bot does not know${named}.`;
    }
    if (typeof item.initiator !== "string" || !INITIATORS.has(item.initiator)) {
      const named =
        typeof item.initiator === "string" ? ` ("${item.initiator.trim().slice(0, 40)}")` : "";
      return `${BOT_POLICY_PATH}: ${where} has an initiator this bot does not know${named}.`;
    }
    if (item.why !== undefined && typeof item.why !== "string")
      return `${BOT_POLICY_PATH}: ${where} has a "why" that is not text.`;
    const why =
      typeof item.why === "string" && item.why.trim()
        ? item.why.trim().slice(0, MAX_WHY)
        : kind === "deny"
          ? `Denied by ${BOT_POLICY_PATH}.`
          : `Allowed by ${BOT_POLICY_PATH}.`;
    rules.push({
      action: item.action as PolicyRule["action"],
      initiator: item.initiator as PolicyRule["initiator"],
      why,
    });
  }
  return rules;
}

/** The policy in `raw`. Empty or not JSON refuses every write. */
export function parseBotPolicy(raw: string): BotPolicy {
  if (!raw.trim()) return broken(`${BOT_POLICY_PATH} is empty.`);
  if (raw.length > MAX_FILE) return broken(`${BOT_POLICY_PATH} is too large to be a policy.`);
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return broken(`${BOT_POLICY_PATH} is not valid JSON.`);
  }
  if (typeof data !== "object" || data === null || Array.isArray(data))
    return broken(`${BOT_POLICY_PATH} must be a JSON object.`);
  const root = data as Record<string, unknown>;
  const deny = parseList(root.deny, "deny");
  if (typeof deny === "string") return broken(deny);
  const allow = parseList(root.allow, "allow");
  if (typeof allow === "string") return broken(allow);
  return { deny, allow, error: null, source: "file" };
}

/**
 * The policy on the default-branch checkout. Only `.aperture/bot.json` is
 * read: a skill, whatever it says, is not a permission.
 */
export function loadBotPolicy(cwd: string): BotPolicy {
  let raw: string;
  try {
    raw = readFileSync(join(cwd, BOT_POLICY_PATH), "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return defaultPolicy();
    return broken(`${BOT_POLICY_PATH} could not be read.`);
  }
  return parseBotPolicy(raw);
}

const matches = (rule: PolicyRule, action: BotAction, initiator: Initiator) =>
  (rule.action === "*" || rule.action === action) &&
  (rule.initiator === "*" || rule.initiator === initiator);

/**
 * Whether this action may proceed. A matching deny wins, then a matching
 * allow. A reply nobody wrote a rule for is still allowed, so a refusal can
 * be said. Anything else is refused.
 */
export function decide(policy: BotPolicy, action: BotAction, initiator: Initiator): Decision {
  if (policy.error && action !== "reply") return { ok: false, rule: policy.error };
  const denied = policy.deny.find((r) => matches(r, action, initiator));
  if (denied) return { ok: false, rule: denied.why };
  const allowed = policy.allow.find((r) => matches(r, action, initiator));
  if (allowed) return { ok: true, rule: allowed.why };
  if (action === "reply") return { ok: true, rule: "A reply is always allowed." };
  return { ok: false, rule: `No rule allows ${action} by ${initiator}.` };
}

/**
 * Who started this run. Work the bot began itself (`always-allow`, a red fix
 * or the brief's idea) is `always-allow` even when the event still says
 * `schedule` or `red`. A tick stays a tick: it is not a comment on the pull
 * request. A comment, a label, a push and a new issue are a person.
 */
export function initiatorOf(
  via: "comment" | "label" | "schedule" | "pull" | "tick" | "issue" | "red",
  unasked: boolean,
): Initiator {
  if (unasked) return "always-allow";
  if (via === "tick") return "tick";
  if (via === "schedule") return "schedule";
  return "person";
}

/** Drops only an exact action and initiator deny. A `*` deny stays, so one click cannot allow everything. */
export function allowAction(policy: BotPolicy, action: BotAction, initiator: Initiator): BotPolicy {
  const deny = policy.deny.filter((entry) => !(entry.action === action && entry.initiator === initiator));
  const allow = policy.allow.some((entry) => matches(entry, action, initiator))
    ? policy.allow
    : [...policy.allow, rule(action, initiator, `Allowed ${action} by ${initiator}.`)];
  return { ...policy, deny, allow, error: null, source: "file" };
}

export type ActAs = "ask" | "auto" | "full";

/**
 * Which of the three ways the current rules already are. This does not add a
 * permission. Ask waits for a person. Auto may open a pull request and asks
 * before a push. Full access lets a schedule, or work the bot starts itself, push.
 */
export function actAs(policy: BotPolicy): { id: ActAs; name: string; line: string } {
  const opens =
    decide(policy, "open-pr", "schedule").ok || decide(policy, "open-pr", "always-allow").ok;
  const pushes = decide(policy, "push", "schedule").ok || decide(policy, "push", "always-allow").ok;
  const personWrites =
    decide(policy, "open-pr", "person").ok ||
    decide(policy, "open-pr", "tick").ok ||
    decide(policy, "push", "person").ok;
  if (pushes)
    return {
      id: "full",
      name: "Full access",
      line: "Full access. It does not ask. A schedule, or work it starts itself, may push.",
    };
  if (opens)
    return {
      id: "auto",
      name: "Auto",
      line: "Auto. It works in the repository and asks before a push.",
    };
  if (personWrites)
    return {
      id: "ask",
      name: "Ask",
      line: "Ask. It waits. A person asks, or ticks a suggestion, before it writes.",
    };
  return {
    id: "ask",
    name: "Ask",
    line: policy.error
      ? "Ask. The policy file could not be trusted, so it waits. Writes are refused."
      : "Ask. It waits. No rule lets it write.",
  };
}

/** The rules as a file, so a pull request can put the built-in ones on the default branch. */
export function policyFile(policy: BotPolicy): string {
  const list = (rows: PolicyRule[]) =>
    rows.map((entry) => ({ action: entry.action, initiator: entry.initiator, why: entry.why }));
  return `${JSON.stringify({ deny: list(policy.deny), allow: list(policy.allow) }, null, 2)}\n`;
}

/** The rules in the order they are read: every deny, then every allow. */
export function policyLines(
  policy: BotPolicy,
): Array<{ effect: "deny" | "allow"; action: string; initiator: string; why: string }> {
  return [
    ...policy.deny.map((r) => ({
      effect: "deny" as const,
      action: r.action,
      initiator: r.initiator,
      why: r.why,
    })),
    ...policy.allow.map((r) => ({
      effect: "allow" as const,
      action: r.action,
      initiator: r.initiator,
      why: r.why,
    })),
  ];
}
