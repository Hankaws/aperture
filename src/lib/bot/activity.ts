/**
 * Aperture Bot's activity across repositories, for the Bot page's feed: each
 * task becomes the moment it was asked and, once there is one, what came of
 * it. Built from the same tasks the task list shows, so the feed says nothing
 * the bot's own comments do not. Pure, for tests on plain data.
 */
import type { MascotMood } from "./mascot.ts";
import { phaseLine } from "./summary.ts";
import { isCheck, isLook, type BotTask, type TaskState } from "./tasks.ts";

/** `checked` and `flagged`: Agent Check on a pull request, clear or red. `looked`: a look-over. */
export type ActivityKind =
  | "asked"
  | "working"
  | "opened"
  | "pushed"
  | "checked"
  | "flagged"
  | "looked"
  | "reviewed"
  | Exclude<TaskState, "waiting" | "working" | "clear">;

export type Activity = {
  /** Unique in the feed: the repository, the task and the kind. */
  id: string;
  /** owner/name */
  repo: string;
  at: string;
  kind: ActivityKind;
  number: number;
  title: string | null;
  task: string;
  /** Who asked, as the feed says it: "@ada", "@grace's label", "A standing job". */
  who: string;
  /** Where a click goes: the pull request or commit, else the bot's reply, else the ask. */
  url: string;
  /** The pull request's number, for "Opened pull request #8". */
  pull: number | null;
  /** One line under the task: checks, files, the phase or the error. */
  detail: string | null;
  /** The rule that refused the run, when `kind` is `declined` for that reason. */
  rule?: string;
  /** The hidden decision, so an allow or a refusal stays after the visible line is edited. */
  decision?: { action: string; initiator: string; sha: string; ok: boolean };
};

function who(task: BotTask): string {
  if (task.via === "schedule") return "A standing job";
  if (task.via === "label") return `@${task.author}'s label`;
  if (task.via === "pull") return `@${task.author}'s push`;
  if (task.via === "tick") return `@${task.author}'s tick`;
  if (task.via === "issue") return `@${task.author}'s new issue`;
  if (task.via === "red") return "Red CI";
  return `@${task.author}`;
}

/** Amber rows that were already a problem, named apart from a warning that is only worth a look. */
export function priorAside(checks: Array<{ status: string; detail: string }>): string | null {
  let failing = 0;
  let there = 0;
  for (const check of checks) {
    if (check.status !== "warn") continue;
    if (/^Already failing\b/i.test(check.detail)) failing += 1;
    else if (/^Already there\b/i.test(check.detail)) there += 1;
  }
  const parts = [
    failing === 1 ? "1 already failing" : failing > 1 ? `${failing} already failing` : "",
    there === 1 ? "1 already there" : there > 1 ? `${there} already there` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function checksLine(task: BotTask): string | null {
  const s = task.summary;
  const parts: string[] = [];
  if (s?.checks?.length) {
    const red = s.checks.filter((c) => c.status === "fail").length;
    const n = s.checks.length;
    const prior = priorAside(s.checks);
    parts.push(
      red
        ? `${red} of ${n} checks red`
        : prior
          ? "nothing red"
          : `${n} ${n === 1 ? "check" : "checks"} clear`,
    );
    if (prior) parts.push(prior);
  }
  if (s?.files?.length) parts.push(s.files.length === 1 ? "1 file" : `${s.files.length} files`);
  return parts.length ? parts.join(" · ") : null;
}

function outcome(task: BotTask): ActivityKind | null {
  switch (task.state) {
    case "waiting":
      return null;
    case "clear":
      if (isLook(task)) return "looked";
      if (task.summary?.kind === "review") return "reviewed";
      if (isCheck(task)) return "checked";
      if (task.summary?.link?.what === "pull") return "opened";
      if (task.summary?.link?.what === "commit") return "pushed";
      return "replied";
    case "red":
      return isCheck(task) ? "flagged" : "red";
    default:
      return task.state;
  }
}

function suggestions(count: number): string {
  if (count === 0) return "Nothing to do right now";
  return count === 1 ? "1 suggestion" : `${count} suggestions`;
}

/** A standing job posted the daily brief. Someone who asked got a look-over. */
export function lookTitle(who: string): string {
  return who === "A standing job" ? "Posted the daily brief" : "Looked the repository over";
}
function lookDetail(note: string | undefined, count: number): string {
  const line = (note ?? "").replace(/\s+/g, " ").trim();
  const first = line.split(/(?<=[.!?])\s/)[0] ?? "";
  const clipped = first.length > 140 ? `${first.slice(0, 139)}…` : first;
  const n = suggestions(count);
  return clipped ? `${clipped} · ${n}` : n;
}

/** The number in a pull request's URL, or null. */
export function pullNumber(url: string | undefined): number | null {
  const match = /\/pull\/(\d+)(?:$|[/#?])/.exec(url ?? "");
  return match ? Number(match[1]) : null;
}

/** A repository's tasks as feed entries: each ask, and what came of it. */
export function activityFrom(repo: string, tasks: BotTask[]): Activity[] {
  const out: Activity[] = [];
  for (const task of tasks) {
    const base = {
      repo,
      number: task.number,
      title: task.thread?.title ?? null,
      task: task.task,
      who: who(task),
    };
    out.push({
      ...base,
      id: `${repo}#${task.id}:asked`,
      at: task.askedAt,
      kind: "asked",
      url: task.askedUrl,
      pull: null,
      detail: task.state === "waiting" ? "Waiting for the workflow to pick it up." : null,
    });
    const kind = outcome(task);
    if (!kind) continue;
    const s = task.summary;
    const rule =
      kind === "declined" && s?.rule?.trim() ? s.rule.trim().slice(0, 300) : undefined;
    const detail =
      kind === "working"
        ? phaseLine(s ?? {})
        : kind === "looked"
          ? lookDetail(s?.note, s?.next?.length ?? 0)
          : kind === "reviewed"
            ? (s?.note ?? null)
            : kind === "declined"
              ? (rule ?? null)
              : kind === "error" || kind === "stopped"
                ? (s?.error ?? checksLine(task))
                : checksLine(task);
    const verdict = s?.decision
      ? `${s.decision.ok ? "Allowed" : "Refused"} ${s.decision.action} by ${s.decision.initiator} at ${s.decision.sha.slice(0, 7)}`
      : null;
    const shown = [detail, verdict].filter(Boolean).join(" · ") || null;
    out.push({
      ...base,
      id: `${repo}#${task.id}:${kind}`,
      // A task that is still working is news now; a settled one, when it settled.
      at: task.updatedAt,
      kind,
      url: s?.link?.url ?? task.replyUrl ?? task.askedUrl,
      pull: kind === "opened" ? pullNumber(s?.link?.url) : null,
      detail: shown,
      ...(rule ? { rule } : {}),
      ...(s?.decision ? { decision: s.decision } : {}),
    });
  }
  return out;
}

/** Every repository's entries, newest first, at most `limit`, and at most `perList` from each. */
export function feedOf(lists: Activity[][], limit = 60, perList = Infinity): Activity[] {
  const time = (a: Activity) => Date.parse(a.at) || 0;
  const all = lists.flatMap((list) =>
    perList === Infinity
      ? list
      : list
          .map((a, i) => ({ a, i }))
          .sort((x, y) => time(y.a) - time(x.a) || y.i - x.i)
          .slice(0, perList)
          // Back in the list's own order, so the tie-break below still puts an outcome before its ask.
          .sort((x, y) => x.i - y.i)
          .map(({ a }) => a),
  );
  // Newest first; at the same moment, the outcome before its ask.
  return all
    .map((a, i) => ({ a, i }))
    .sort((x, y) => time(y.a) - time(x.a) || y.i - x.i)
    .slice(0, limit)
    .map(({ a }) => a);
}

/** What the feed says happened, in a few words. */
export function headline(a: Activity): string {
  switch (a.kind) {
    case "asked":
      if (a.who.endsWith("'s push")) return `${a.who.slice(0, -7)} pushed`;
      if (a.who.endsWith("'s tick")) return `${a.who.slice(0, -7)} ticked a suggestion`;
      if (a.who.endsWith("'s new issue")) return `${a.who.slice(0, -12)} opened an issue`;
      if (a.who === "Red CI")
        return `${a.task.split(" at ")[0]!.replace(/^Fix what is red on /, "")} went red`;
      return a.who === "A standing job" ? "A standing job asked" : `${a.who} asked`;
    case "working":
      return "Working";
    case "opened":
      return a.pull ? `Opened pull request #${a.pull}` : "Opened a pull request";
    case "pushed":
      return "Pushed a commit to the pull request";
    case "red":
      return "Stopped: Agent Check still red, nothing pushed";
    case "checked":
      return "Checked the pull request: nothing red";
    case "flagged":
      return "Checked the pull request: red, not ready to merge";
    case "looked":
      return lookTitle(a.who);
    case "reviewed":
      return "Reviewed the pull request";
    case "stopped":
      return "Stopped";
    case "no-change":
      return "Found nothing to change";
    case "declined":
      return a.rule ? `Refused: ${a.rule}` : "Declined: the pull request is from a fork";
    case "error":
      return "Hit an error";
    case "ended":
      return "The run ended without a reply";
    case "silent":
      return "No answer from the workflow";
    case "replied":
      return "Answered";
  }
}

/** The feed's day headings: Today, Yesterday, then the date, in the viewer's time zone. */
export function dayLabel(at: string, now: number): string {
  const day = (t: number) => {
    const d = new Date(t);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  };
  const then = Date.parse(at);
  if (!Number.isFinite(then)) return "Earlier";
  const days = Math.round((day(now) - day(then)) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return new Date(then).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

/** Entries grouped under their day, in feed order. */
export function byDay(items: Activity[], now: number): Array<{ day: string; items: Activity[] }> {
  const groups: Array<{ day: string; items: Activity[] }> = [];
  for (const item of items) {
    const day = dayLabel(item.at, now);
    const last = groups.at(-1);
    if (last && last.day === day) last.items.push(item);
    else groups.push({ day, items: [item] });
  }
  return groups;
}

/** "just now", "5 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (!Number.isFinite(seconds)) return "";
  if (seconds < 60) return "just now";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

/** How fresh news stays news: a pull request opened yesterday is still "done". */
const FRESH_MS = 24 * 60 * 60_000;

export type BotStatus = {
  mood: MascotMood;
  /** One line for the roster and the room's header. */
  line: string;
  tone: "accent" | "ok" | "danger" | "warn" | "muted";
  at: string;
};

/**
 * What a bot is up to, from the newest feed entry on its repository: working
 * or queued, done, stuck, or quiet. Done and stuck fade back to its own face
 * after a day; the line stays.
 */
export function statusOf(items: Activity[], repo: string, now: number): BotStatus | null {
  const name = repo.toLowerCase();
  const a = items.find((item) => item.repo.toLowerCase() === name);
  if (!a) return null;
  const fresh = now - (Date.parse(a.at) || 0) < FRESH_MS;
  const n = `#${a.number}`;
  const was = (mood: MascotMood, line: string, tone: BotStatus["tone"]): BotStatus => ({
    mood: fresh ? mood : "idle",
    line,
    tone: fresh ? tone : "muted",
    at: a.at,
  });
  switch (a.kind) {
    case "asked":
      // The newest entry is an ask: nothing has come of it yet.
      return { mood: "working", line: `Queued on ${n}`, tone: "accent", at: a.at };
    case "working":
      return { mood: "working", line: `Working on ${n}`, tone: "accent", at: a.at };
    case "opened":
      return was("done", `Opened pull request #${a.pull ?? a.number}`, "ok");
    case "pushed":
      return was("done", `Pushed to ${n}`, "ok");
    case "red":
      return was("stuck", `Stuck: checks red on ${n}`, "danger");
    case "checked": {
      const failing = a.detail?.match(/\d+ already failing/)?.[0];
      return was("done", failing ? `Checked ${n}: clear, ${failing}` : `Checked ${n}: clear`, "ok");
    }
    case "flagged":
      return was("done", `Found red on ${n}`, "danger");
    case "looked": {
      const note = a.detail?.split(" · ")[0];
      const said =
        note && note !== "Nothing to do right now" && !/^\d+ suggestions?$/.test(note)
          ? `: ${note}`
          : "";
      return was("done", `${lookTitle(a.who)}${said}`, "ok");
    }
    case "reviewed":
      return was("done", `Reviewed ${n}`, "ok");
    case "error":
      return was("stuck", `Hit an error on ${n}`, "danger");
    case "stopped":
    case "ended":
      return was("stuck", `Stopped on ${n}`, "warn");
    case "silent":
      return was("stuck", `No answer on ${n}`, "warn");
    case "no-change":
      return was("idle", `Nothing to change on ${n}`, "muted");
    case "declined":
      return was("idle", a.rule ? `Refused: ${a.rule}` : `Declined ${n}`, "muted");
    case "replied":
      return was("idle", `Answered on ${n}`, "muted");
  }
}
