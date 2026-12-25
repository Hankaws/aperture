/**
 * Standing jobs: what the bot does when the workflow's schedule (or a manual
 * run) starts it, set by the `scheduled` input. `fix-ci` fixes whatever is
 * red on the default branch; `look-over` reads how the repository stands and
 * suggests what to do, changing nothing (`look.ts`); any other text is a task
 * to do each time.
 *
 * A job reports on a tracking issue, one per job, found again by its title,
 * so its pull requests say `Fixes #n` and the Bot page sees it like any task.
 * A job that changes code does nothing when there is nothing to do: the
 * branch is green, or a pull request it opened for that issue is still
 * waiting for review. A look-over always runs: saying all is quiet is news.
 *
 * A red run on the default branch (`planRed`) is explained on its own issue
 * too, once per red commit; the fix waits for a tick.
 */
import { shownText } from "../../../src/lib/bot/shown-text.ts";
import { readSummary } from "../../../src/lib/bot/summary.ts";
import type { Command, RedRun } from "./event.ts";
import type { CheckFailure, GitHub } from "./github.ts";

export type Job = { kind: "fix-ci" } | { kind: "look-over" } | { kind: "task"; task: string };

export function jobFrom(scheduled: string | undefined): Job | null {
  const text = scheduled?.trim() ?? "";
  if (!text) return null;
  const word = text.toLowerCase();
  if (word === "fix-ci") return { kind: "fix-ci" };
  if (word === "look-over") return { kind: "look-over" };
  return { kind: "task", task: text };
}

/** The task a look-over's summary carries, as the Bot page shows it. */
export const LOOK_TASK = "Look the repository over and suggest what to do next.";

/** A look-over that starts again this soon continues from the last one. */
export const CONTINUE_MS = 15 * 60_000;

/**
 * The look-over's task. When the last one was posted within fifteen minutes,
 * this run continues from it instead of starting over.
 */
export function continueLook(
  task: string,
  last: { body: string; at: string } | null,
  now: number,
): string {
  if (!last) return task;
  const at = Date.parse(last.at);
  if (!Number.isFinite(at) || now - at > CONTINUE_MS || now < at) return task;
  const said = shownText(last.body).replace(/\s+/g, " ").trim().slice(0, 800);
  if (!said) return task;
  return `${task}\n\nContinue from the last look-over, posted moments ago. Do not start over.\n\n${said}`;
}

export function jobTitle(job: Job, branch: string): string {
  if (job.kind === "fix-ci") return `Aperture Bot: fix what is red on ${branch}`;
  if (job.kind === "look-over") return "Aperture Bot: looking things over";
  const first = job.task.split("\n")[0]!.trim();
  return `Aperture Bot: ${first.length <= 60 ? first : `${first.slice(0, 59)}…`}`;
}

const MAX_FAILURES = 8;
const MAX_ANNOTATIONS = 10;
const DETAIL_CHARS = 1_500;

/** The task for a red branch: which checks fail, and what they said. */
export function fixCiTask(branch: string, sha: string, failures: CheckFailure[]): string {
  const lines = [
    `These checks fail on ${branch} at ${sha.slice(0, 7)}. Find why in the code, and fix it so they pass.`,
    "Never skip, delete or weaken a test to get there: if a test is wrong, say why in your answer and leave it.",
    "",
  ];
  for (const f of failures.slice(0, MAX_FAILURES)) {
    lines.push(`- ${f.name}`);
    if (f.detail.trim())
      lines.push(`  ${f.detail.trim().slice(0, DETAIL_CHARS).replace(/\n/g, "\n  ")}`);
    for (const a of f.annotations.slice(0, MAX_ANNOTATIONS)) lines.push(`  ${a}`);
  }
  if (failures.length > MAX_FAILURES) lines.push(`- and ${failures.length - MAX_FAILURES} more`);
  return lines.join("\n");
}

export type Planned = { command: Command } | { skip: string };

/** The command a job comes to on this run, or why it does nothing. */
export async function planJob(
  gh: GitHub,
  job: Job,
  repo: { owner: string; repo: string },
): Promise<Planned> {
  const branch = await gh.defaultBranch();
  let task = job.kind === "task" ? job.task : "";
  let body =
    job.kind === "task"
      ? `A standing job for Aperture Bot, run on the workflow's schedule:\n\n> ${job.task.replace(/\n/g, "\n> ")}`
      : "";
  if (job.kind === "look-over") {
    task = LOOK_TASK;
    body = [
      "Aperture Bot looks this repository over on its workflow's schedule and posts what it finds here: how things stand, and what it would do next.",
      "",
      "It changes nothing. To have a suggestion done, tick its box, send it from the Bot page, or comment `/aperture` and the task.",
    ].join("\n");
  }
  if (job.kind === "fix-ci") {
    const sha = await gh.head(branch);
    const failures = sha ? await gh.failures(sha) : [];
    if (failures.length === 0) return { skip: `${branch} is green: nothing to fix.` };
    task = fixCiTask(branch, sha, failures);
    body = `Aperture Bot's nightly job found checks failing on ${branch}.\n\n${task}`;
  }
  const title = jobTitle(job, branch);
  const open = await gh.openIssues();
  const existing = open.find((i) => !i.isPull && i.title === title);
  if (existing && job.kind !== "look-over") {
    const waiting = (await gh.openPulls()).find((p) =>
      p.headRef.startsWith(`aperture/${existing.number}-`),
    );
    if (waiting)
      return {
        skip: `a pull request for #${existing.number} is waiting for review: ${waiting.url}`,
      };
  }
  const number = existing?.number ?? (await gh.createIssue(title, body));
  if (existing && job.kind === "look-over") {
    const last = (await gh.comments(existing.number))
      .filter((c) => c.authorType === "Bot" && c.createdAt)
      .at(-1);
    if (last?.createdAt)
      task = continueLook(task, { body: last.body, at: last.createdAt }, Date.now());
  }
  return {
    command: {
      number,
      isPull: false,
      title,
      body,
      task,
      commentId: null,
      author: "schedule",
      via: "schedule",
      ...(job.kind === "look-over" ? { look: true } : {}),
      owner: repo.owner,
      repo: repo.repo,
      defaultBranch: branch,
    },
  };
}

/** The bot's issue for a red default branch: one, kept for every red run until someone closes it. */
export function redTitle(branch: string): string {
  return `Aperture Bot: ${branch} is red`;
}

/** The task a red run's reply offers to tick: its commit is in it, so each red commit is told apart. */
export function redTask(red: Pick<RedRun, "branch" | "sha">): string {
  return `Fix what is red on ${red.branch} at ${red.sha.slice(0, 7)}`;
}

/**
 * The command a red run comes to: its issue, with what fails as the issue's
 * body (what a ticked fix reads), or why there is nothing to do: the checks
 * are green again, or this commit was already explained.
 */
export async function planRed(gh: GitHub, red: RedRun): Promise<Planned> {
  const failures = await gh.failures(red.sha);
  if (failures.length === 0)
    return { skip: `nothing fails on ${red.branch} at ${red.sha.slice(0, 7)} any more.` };
  const title = redTitle(red.branch);
  const task = redTask(red);
  const body = [
    `${red.workflow} finished red on ${red.branch}${red.url ? ` ([the run](${red.url}))` : ""}. Aperture Bot explains why below, and fixes it when someone who can write ticks its suggestion.`,
    "",
    fixCiTask(red.branch, red.sha, failures),
  ].join("\n");
  const existing = (await gh.openIssues()).find((i) => !i.isPull && i.title === title);
  let number: number;
  if (existing) {
    const said = (await gh.comments(existing.number)).some((c) => {
      const s = c.authorType === "Bot" ? readSummary(c.body) : null;
      return s?.via === "red" && s.task === task;
    });
    if (said)
      return { skip: `${red.sha.slice(0, 7)} is already explained on #${existing.number}.` };
    await gh.editIssue(existing.number, body);
    number = existing.number;
  } else {
    number = await gh.createIssue(title, body);
  }
  return {
    command: {
      number,
      isPull: false,
      title,
      body,
      task,
      commentId: null,
      author: red.workflow,
      via: "red",
      red,
      owner: red.owner,
      repo: red.repo,
      defaultBranch: red.branch,
    },
  };
}
