/**
 * The Bot page's server side: everything goes through GitHub with the token
 * on the account, and nothing is stored here. Asking the bot is posting the
 * same `/aperture` comment a person would, so the workflow's own gate (write
 * access), sandbox and budget apply unchanged.
 */
import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import { overLimit } from "@/lib/security/rate-limit";
import {
  botActivityInput,
  botAskInput,
  botIdeaInput,
  botLessonInput,
  botChatInput,
  botAppInput,
  botJobsInput,
  botTeamBriefInput,
  botTeamInput,
  botRepoInput,
  botRulePullInput,
  botSetupInput,
} from "@/lib/security/inputs";
import { activityFrom, feedOf, type Activity } from "@/lib/bot/activity";
import { ideasFrom, inboxOf, type Idea } from "@/lib/bot/ideas";
import { addWeeks, EMPTY_WEEK, weekFrom, type Week } from "@/lib/bot/week";
import { channel } from "@/lib/bot/channel";
import { openedPulls } from "@/lib/bot/usage";
import { waitingPulls, type WaitingPull } from "@/lib/bot/next-up";
import { addLearned, EMPTY_LEARNED, learnedFrom, type Learned } from "@/lib/bot/learned";
import { failureLine } from "@/lib/billing/link-check";
import type { ProviderId } from "@/lib/billing/plans";
import { noteFirst } from "@/lib/bot/model-fallback";
import {
  LESSON_DAYS,
  LESSON_PULLS,
  lessonsOf,
  notesFrom,
  withIgnored,
  type Lesson,
} from "@/lib/bot/lessons";
import { addTastes, tasteOf, type Taste } from "@/lib/bot/taste";
import { skillUsage, type SkillUse } from "@/lib/bot/skill-usage";
import { skillSuggestions, type SkillSuggestion } from "@/lib/bot/skill-suggest";
import { isSkillPath, projectSkills, SKILLS_DIR, type Skill } from "@/lib/workspace/skills";
import { strikeIdea, unstrikeIdea } from "@/lib/bot/struck";
import { readSummary } from "@/lib/bot/summary";
import { replyMemories, type Memory } from "@/lib/bot/memory";
import { briefState, otherJob, withTeamBrief, type BriefState } from "@/lib/bot/team-jobs";
import { runBotChat, type BotChatGithub, type ChatTurn, type Proposal } from "@/lib/bot/chat";
import {
  ciText,
  filesText,
  openText,
  releasesText,
  tasksText,
  threadText,
} from "@/lib/bot/github-text";
import {
  DEFAULT_TRIGGER,
  endedRun,
  runId,
  tasksFrom,
  cleanScheduled,
  NIGHTLY,
  PROVIDER_SECRET,
  WEEKLY,
  withJobs,
  SLACK_SECRET,
  workflowFile,
  workflowUse,
  WORKFLOW_PATH,
  MAX_TASKS,
  APP_ID_VARIABLE,
  APP_KEY_SECRET,
  type Jobs,
  type BotTask,
  type RawComment,
  type Thread,
} from "@/lib/bot/tasks";
import { checksFromGithub } from "./ci";
import { parseGithubUrl } from "./parse";

/** The server-only half, loaded when a handler runs. */
const github = () => import("./bot-github.server");

type Get = (url: string) => Promise<{ status: number; body: unknown }>;

type Failure = { ok: false; error: string };

export type BotSetup = {
  fullName: string;
  defaultBranch: string;
  /** The person can push here: Set up is theirs to do. */
  canWrite: boolean;
  /** The person administers the repository, so the secret and setting below could be read. */
  isAdmin: boolean;
  /** `jobs`: its standing jobs; the page can change them only at WORKFLOW_PATH. */
  workflow: {
    path: string;
    secret: string | null;
    trigger: string;
    jobs: Jobs;
    /** It posts as the repository's own GitHub App. */
    app: boolean;
  } | null;
  /** "User" or "Organization": where a GitHub App for it is created. */
  ownerType: string;
  /** The App's ID variable and private key secret exist. Null: this token cannot tell. */
  appVariable: boolean | null;
  appSecret: boolean | null;
  /** The secret the workflow reads exists. Null: this token cannot tell. */
  secret: boolean | null;
  /** "Allow GitHub Actions to create and approve pull requests" is on. Null: this token cannot tell. */
  pullsAllowed: boolean | null;
  open: Array<{ number: number; title: string; isPull: boolean }>;
};

const API = "https://api.github.com";

/** The repository's API base, or null when the name is not one. */
function repoBase(owner: string, repo: string): string | null {
  const parsed = parseGithubUrl(`${owner}/${repo}`);
  if (!parsed || parsed.ref) return null;
  return `${API}/repos/${parsed.owner}/${parsed.repo}`;
}

function fromBase64(text: string): string {
  return Buffer.from(text.replace(/\n/g, ""), "base64").toString("utf8");
}

/** One line, control characters dropped. */
function oneLine(text: string, max: number): string {
  let out = "";
  for (const ch of text) out += (ch.codePointAt(0) ?? 0) <= 31 ? " " : ch;
  return out.replace(/\s+/g, " ").trim().slice(0, max);
}

/** Text with its line breaks, other control characters dropped. */
function multiLine(text: string, max: number): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    out += code <= 31 && ch !== "\n" ? " " : ch;
  }
  return out.trim().slice(0, max);
}

async function findWorkflow(base: string, get: Get): Promise<BotSetup["workflow"]> {
  const dir = await get(`${base}/contents/.github/workflows`);
  if (dir.status !== 200 || !Array.isArray(dir.body)) return null;
  const files = (dir.body as Array<{ name?: string; path?: string; type?: string }>)
    .filter((f) => f.type === "file" && /\.ya?ml$/i.test(f.name ?? "") && f.path)
    // The file Set up adds first, then the rest as GitHub lists them.
    .sort((a, b) => Number(b.path === WORKFLOW_PATH) - Number(a.path === WORKFLOW_PATH))
    .slice(0, 10);
  for (const file of files) {
    const got = await get(`${base}/contents/${file.path}`);
    const content = (got.body as { content?: string; encoding?: string }).content;
    if (got.status !== 200 || typeof content !== "string") continue;
    const use = workflowUse(fromBase64(content));
    if (use.uses)
      return {
        path: file.path!,
        secret: use.secret,
        trigger: use.trigger,
        jobs: use.jobs,
        app: use.app,
      };
  }
  return null;
}

/** `.aperture/bot.json` on the default branch, or the built-in rules when the file is absent. */
export const botRules = createServerFn({ method: "POST" })
  .validator(botRepoInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }) => {
    const busy = await overLimit("bot", context.userId);
    if (busy) return { ok: false as const, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false as const, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false as const, error: "That repo name is not valid." };
    const repo = await githubJson(base, token);
    if (repo.status !== 200)
      return { ok: false as const, error: "Repo not found, or the token cannot see it." };
    const branch = String((repo.body as { default_branch?: string }).default_branch ?? "main");
    const file = await githubJson(
      `${base}/contents/.aperture/bot.json?ref=${encodeURIComponent(branch)}`,
      token,
    );
    const { defaultPolicy, parseBotPolicy, policyLines } = await import("@/lib/bot/policy.ts");
    if (file.status === 404) {
      const policy = defaultPolicy();
      return {
        ok: true as const,
        source: policy.source,
        branch,
        error: null,
        lines: policyLines(policy),
      };
    }
    if (file.status !== 200)
      return { ok: false as const, error: `GitHub returned ${file.status}.` };
    const body = file.body as { content?: string };
    const raw =
      typeof body.content === "string"
        ? Buffer.from(body.content.replace(/\n/g, ""), "base64").toString("utf8")
        : "";
    const policy = parseBotPolicy(raw);
    return {
      ok: true as const,
      source: policy.source,
      branch,
      error: policy.error,
      lines: policyLines(policy),
    };
  });

const RULE_WHO = {
  person: "a person",
  tick: "a tick",
  schedule: "a schedule",
  "always-allow": "work the bot starts itself",
  "*": "anyone",
} as const;

/**
 * Opens a pull request that edits `.aperture/bot.json` on the default branch.
 * The file is read again here. A pull request cannot loosen the copy that
 * judges it, because the bot reads this file before it checks that pull request out.
 */
export const botRulePull = createServerFn({ method: "POST" })
  .validator(botRulePullInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<{ ok: true; url: string } | Failure> => {
    const busy = await overLimit("botAsk", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false, error: "That repo name is not valid." };
    const call: Call = (url, init) => githubJson(url, token, init);
    try {
      const repo = await call(base);
      if (repo.status !== 200)
        return { ok: false, error: "Repo not found, or the token cannot see it." };
      const branch = String((repo.body as { default_branch?: string }).default_branch ?? "main");
      const file = await call(
        `${base}/contents/.aperture/bot.json?ref=${encodeURIComponent(branch)}`,
      );
      const { allowAction, decide, defaultPolicy, parseBotPolicy, policyFile } =
        await import("@/lib/bot/policy.ts");
      let policy = defaultPolicy();
      let sha: string | undefined;
      if (file.status === 404) policy = defaultPolicy();
      else if (file.status !== 200) return { ok: false, error: `GitHub returned ${file.status}.` };
      else {
        const body = file.body as { content?: string; sha?: string };
        sha = typeof body.sha === "string" ? body.sha : undefined;
        policy = parseBotPolicy(typeof body.content === "string" ? fromBase64(body.content) : "");
      }
      if (policy.error)
        return {
          ok: false,
          error:
            "The file on the default branch could not be read. Fix it before a pull request replaces it.",
        };
      const action = data.action;
      const initiator = data.initiator;
      const who = RULE_WHO[initiator];
      let content: string;
      let title: string;
      let message: string;
      let stillDenied = false;
      if (data.intent === "keep") {
        const exact = policy.deny.some(
          (entry) => entry.action === action && entry.initiator === initiator,
        );
        if (policy.source === "file" && exact)
          return { ok: false, error: "That deny is already in the file." };
        const base = policy.source === "default" ? defaultPolicy() : policy;
        content = policyFile({
          ...base,
          deny: exact
            ? base.deny
            : [...base.deny, { action, initiator, why: `Denied ${action} by ${initiator}.` }],
          error: null,
          source: "file",
        });
        title =
          policy.source === "default" && exact
            ? "Write the bot rules into .aperture/bot.json"
            : `Keep the deny of ${action} by ${who}`;
        message = title;
      } else if (initiator === "*") {
        const deny = policy.deny.filter(
          (entry) => !(entry.action === action && entry.initiator === "*"),
        );
        const allow = policy.allow.some(
          (entry) => entry.action === action && entry.initiator === "*",
        )
          ? policy.allow
          : [
              ...policy.allow,
              { action, initiator: "*" as const, why: `Allowed ${action} by anyone.` },
            ];
        content = policyFile({ ...policy, deny, allow, error: null, source: "file" });
        title = `Allow ${action} by ${who}`;
        message = title;
      } else {
        const next = allowAction(policy, action, initiator);
        content = policyFile(next);
        stillDenied = !decide(next, action, initiator).ok;
        if (policy.source === "file" && content === policyFile(policy)) {
          return {
            ok: false,
            error: stillDenied
              ? "A broader deny still covers this. It is not removed automatically."
              : "That is already in the file.",
          };
        }
        title = `Allow ${action} by ${who}`;
        message = title;
      }
      const body = [
        data.intent === "keep" && policy.source === "default"
          ? "Writes the built-in bot rules into `.aperture/bot.json`, so a deny that is only implied today is a line in the file."
          : data.intent === "keep"
            ? `Keeps the deny of \`${action}\` by ${who} in \`.aperture/bot.json\`.`
            : `Allows \`${action}\` by ${who} in \`.aperture/bot.json\`. An exact deny of that pair is removed. A deny of everything is left as it is.`,
        ...(stillDenied
          ? [
              "",
              `A broader deny still covers \`${action}\` by ${who}. This pull request does not remove it.`,
            ]
          : []),
        "",
        "A pull request cannot change the rules that judge it. This file is read from the default branch before a pull request is checked out.",
        "",
        "Opened from Aperture.",
      ].join("\n");
      return await proposeBotRules(call, base, {
        content,
        sha,
        branch: `aperture-bot-rules-${action}-${initiator === "*" ? "anyone" : initiator}`,
        message,
        title,
        body,
      });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/** Writes `.aperture/bot.json` on a new branch and opens a pull request. Merging is left to people. */
async function proposeBotRules(
  call: Call,
  base: string,
  change: {
    content: string;
    sha?: string;
    branch: string;
    message: string;
    title: string;
    body: string;
  },
): Promise<{ ok: true; url: string } | Failure> {
  const repo = await call(base);
  if (repo.status !== 200)
    return { ok: false, error: "Repo not found, or the token cannot see it." };
  const defaultBranch = String((repo.body as { default_branch?: string }).default_branch ?? "main");
  const head = await call(`${base}/git/ref/heads/${encodeURIComponent(defaultBranch)}`);
  const tip = (head.body as { object?: { sha?: string } }).object?.sha;
  if (head.status !== 200 || !tip) return { ok: false, error: `Could not read ${defaultBranch}.` };

  let branch = change.branch;
  let made = await call(`${base}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: tip }),
  });
  if (made.status === 422) {
    branch = `${change.branch}-${Date.now().toString(36)}`;
    made = await call(`${base}/git/refs`, {
      method: "POST",
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: tip }),
    });
  }
  if (made.status === 403 || made.status === 404)
    return { ok: false, error: "This token cannot push to that repo." };
  if (made.status !== 201)
    return { ok: false, error: `GitHub would not make a branch (${made.status}).` };

  const dropBranch = () =>
    call(`${base}/git/refs/heads/${encodeURIComponent(branch)}`, { method: "DELETE" }).catch(
      () => undefined,
    );
  const file = await call(`${base}/contents/.aperture/bot.json`, {
    method: "PUT",
    body: JSON.stringify({
      message: change.message,
      content: Buffer.from(change.content).toString("base64"),
      branch,
      ...(change.sha ? { sha: change.sha } : {}),
    }),
  });
  if (file.status === 403 || file.status === 404) {
    await dropBranch();
    return { ok: false, error: "This token cannot write .aperture/bot.json." };
  }
  if (file.status === 409 || file.status === 422) {
    await dropBranch();
    return {
      ok: false,
      error: ".aperture/bot.json already says that, or it changed. Check again.",
    };
  }
  if (file.status !== 201 && file.status !== 200) {
    await dropBranch();
    return { ok: false, error: `GitHub would not write the rules (${file.status}).` };
  }
  const pull = await call(`${base}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: change.title,
      head: branch,
      base: defaultBranch,
      body: change.body,
    }),
  });
  if (pull.status !== 201)
    return {
      ok: false,
      error: `The rules are on ${branch}, but GitHub would not open the pull request (${pull.status}).`,
    };
  return { ok: true, url: String((pull.body as { html_url?: string }).html_url ?? "") };
}

export const botSetup = createServerFn({ method: "POST" })
  .validator(botRepoInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<({ ok: true } & BotSetup) | Failure> => {
    const busy = await overLimit("bot", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false, error: "That repo name is not valid." };
    try {
      const repo = await githubJson(base, token);
      if (repo.status === 401)
        return { ok: false, error: "GitHub rejected the token on your account." };
      if (repo.status !== 200)
        return { ok: false, error: "Repo not found, or the token cannot see it." };
      const info = repo.body as {
        full_name?: string;
        default_branch?: string;
        permissions?: { admin?: boolean; push?: boolean };
        owner?: { type?: string };
      };
      const isAdmin = Boolean(info.permissions?.admin);
      const [workflow, open] = await Promise.all([
        findWorkflow(base, (url) => githubJson(url, token)),
        githubJson(`${base}/issues?state=open&sort=updated&direction=desc&per_page=30`, token),
      ]);
      let secret: boolean | null = null;
      let pullsAllowed: boolean | null = null;
      let appVariable: boolean | null = null;
      let appSecret: boolean | null = null;
      if (isAdmin) {
        const [secrets, permissions, variable] = await Promise.all([
          githubJson(`${base}/actions/secrets?per_page=100`, token),
          githubJson(`${base}/actions/permissions/workflow`, token),
          githubJson(`${base}/actions/variables/${APP_ID_VARIABLE}`, token),
        ]);
        if (secrets.status === 200) {
          const names = (
            (secrets.body as { secrets?: Array<{ name?: string }> }).secrets ?? []
          ).map((s) => s.name);
          if (workflow?.secret) secret = names.includes(workflow.secret);
          appSecret = names.includes(APP_KEY_SECRET);
        }
        if (variable.status === 200) appVariable = true;
        else if (variable.status === 404) appVariable = false;
        if (permissions.status === 200)
          pullsAllowed = Boolean(
            (permissions.body as { can_approve_pull_request_reviews?: boolean })
              .can_approve_pull_request_reviews,
          );
      }
      const items = open.status === 200 && Array.isArray(open.body) ? open.body : [];
      return {
        ok: true,
        fullName: String(info.full_name ?? `${data.owner}/${data.repo}`),
        defaultBranch: String(info.default_branch ?? "main"),
        canWrite: Boolean(info.permissions?.push) || isAdmin,
        isAdmin,
        workflow,
        secret,
        pullsAllowed,
        ownerType: String(info.owner?.type ?? "User"),
        appVariable,
        appSecret,
        open: items.flatMap((row) => {
          const r = row as { number?: number; title?: string; pull_request?: unknown };
          return typeof r.number === "number"
            ? [
                {
                  number: r.number,
                  title: oneLine(r.title ?? "", 200),
                  isPull: Boolean(r.pull_request),
                },
              ]
            : [];
        }),
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/** Runs looked up per refresh, for tasks the bot still calls working. */
const MAX_RUN_LOOKUPS = 4;
/** Threads looked up one by one, when the recent list does not have them. */
const MAX_THREAD_LOOKUPS = 5;

/**
 * The repository's bot tasks, newest first, with their threads and whether a
 * working run has ended. `quick`: read the threads only when there are tasks,
 * so a repository without the bot costs one request.
 */
async function loadTasks(
  base: string,
  get: Get,
  { quick = false }: { quick?: boolean } = {},
): Promise<{ ok: true; tasks: BotTask[]; threads: Map<number, Thread> } | Failure> {
  const recentUrl = `${base}/issues?state=all&sort=updated&direction=desc&per_page=50`;
  const early = quick ? null : get(recentUrl);
  const comments = await get(`${base}/issues/comments?sort=updated&direction=desc&per_page=100`);
  if (comments.status === 401)
    return { ok: false, error: "GitHub rejected the token on your account." };
  if (comments.status !== 200 || !Array.isArray(comments.body))
    return { ok: false, error: `GitHub returned ${comments.status}.` };
  if (quick && tasksFrom(comments.body as RawComment[], new Map()).length === 0)
    return { ok: true, tasks: [], threads: new Map() };
  const recent = await (early ?? get(recentUrl));
  const threads = new Map<number, Thread>();
  const addThread = (row: unknown) => {
    const r = row as {
      number?: number;
      title?: string;
      pull_request?: { merged_at?: string | null } | null;
      state?: string;
    };
    if (typeof r.number === "number")
      threads.set(r.number, {
        title: oneLine(r.title ?? "", 200),
        isPull: Boolean(r.pull_request),
        open: r.state !== "closed",
        ...(r.pull_request?.merged_at ? { merged: true } : {}),
      });
  };
  if (recent.status === 200 && Array.isArray(recent.body)) recent.body.forEach(addThread);
  let tasks = tasksFrom(comments.body as RawComment[], threads).slice(0, MAX_TASKS);
  // Quick: no lookups one by one (thread titles, whether a run ended); the room does those.
  const missing = quick
    ? []
    : [...new Set(tasks.filter((t) => !t.thread).map((t) => t.number))].slice(
        0,
        MAX_THREAD_LOOKUPS,
      );
  // And the pull requests the tasks opened, for whether each merged (a bot's Usage).
  const pullsMissing = quick
    ? []
    : openedPulls(tasks)
        .filter((n) => !threads.has(n) && !missing.includes(n))
        .slice(0, MAX_THREAD_LOOKUPS);
  await Promise.all(
    [...missing, ...pullsMissing].map(async (n) => {
      const got = await get(`${base}/issues/${n}`);
      if (got.status === 200) addThread(got.body);
    }),
  );
  const working = quick
    ? []
    : tasks.filter((t) => t.state === "working" && t.summary?.run).slice(0, MAX_RUN_LOOKUPS);
  const runs = new Map<number, { status?: string; conclusion?: string | null }>();
  await Promise.all(
    working.map(async (t) => {
      const id = runId(t.summary!.run);
      if (id === null) return;
      const got = await get(`${base}/actions/runs/${id}`);
      if (got.status === 200) runs.set(t.id, got.body as { status?: string });
    }),
  );
  tasks = tasks.map((t) => {
    const run = runs.get(t.id);
    const ended = run ? endedRun(t, run) : t;
    return { ...ended, thread: threads.get(t.number) ?? null };
  });
  return { ok: true, tasks, threads };
}

/** Whether each pull request the tasks opened is open, and whether it merged, by number. */
export type BotPulls = Record<number, { open: boolean; merged: boolean }>;

export type BotTasks = { ok: true; tasks: BotTask[]; pulls: BotPulls } | Failure;

export const botTasks = createServerFn({ method: "POST" })
  .validator(botRepoInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<BotTasks> => {
    const busy = await overLimit("bot", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false, error: "That repo name is not valid." };
    try {
      const out = await loadTasks(base, (url) => githubJson(url, token));
      if (!out.ok) return out;
      const pulls: BotPulls = {};
      for (const n of openedPulls(out.tasks)) {
        const thread = out.threads.get(n);
        if (thread) pulls[n] = { open: thread.open, merged: Boolean(thread.merged) };
      }
      return { ok: true, tasks: out.tasks, pulls };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/** The activity feed reads this many of the person's most recently pushed repositories, */
const ACTIVITY_REPOS = 15;
/** this many at a time. */
const ACTIVITY_PARALLEL = 5;

/**
 * `ideas`: what the bot's replies still suggest, for the Ideas inbox
 * (`ideas.ts`); `week`: what the bots did in the last seven days (`week.ts`).
 */
export type BotActivity =
  | {
      ok: true;
      activity: Activity[];
      ideas: Idea[];
      week: Week;
      /** The bots' pull requests still open, for Next up (`next-up.ts`). */
      pulls: WaitingPull[];
      /** The kinds of work the maintainer took lately, most first (`taste.ts`). */
      taste: Taste;
      /** What the bots learned lately: work taken and turned down (`learned.ts`). */
      learned: Learned;
      repos: number;
    }
  | Failure;

/** What the bot did across the team's repositories, or the person's most recently pushed, newest first. */
export const botActivity = createServerFn({ method: "POST" })
  .validator(botActivityInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<BotActivity> => {
    const busy = await overLimit("bot", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const get: Get = (url) => githubJson(url, token);
    try {
      let names: string[];
      if (data.repos?.length) {
        // The team's repositories, each once.
        const seen = new Set<string>();
        names = data.repos.filter((r) => {
          const key = r.toLowerCase();
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        });
      } else {
        const listed = await get(
          `${API}/user/repos?per_page=${ACTIVITY_REPOS}&sort=pushed&affiliation=owner,collaborator,organization_member`,
        );
        if (listed.status === 401)
          return { ok: false, error: "GitHub rejected the token on your account." };
        if (listed.status !== 200 || !Array.isArray(listed.body))
          return { ok: false, error: `GitHub returned ${listed.status}.` };
        names = (listed.body as Array<{ full_name?: unknown }>)
          .map((r) => (typeof r.full_name === "string" ? r.full_name : ""))
          .filter(Boolean);
      }
      names = names.slice(0, ACTIVITY_REPOS);
      const lists: Activity[][] = [];
      const ideaLists: Idea[][] = [];
      const weeks: Week[] = [];
      const pullLists: WaitingPull[][] = [];
      const tastes: Taste[] = [];
      const learnedLists: Learned[] = [];
      for (let i = 0; i < names.length; i += ACTIVITY_PARALLEL) {
        const batch = await Promise.all(
          names.slice(i, i + ACTIVITY_PARALLEL).map(async (fullName) => {
            const [owner = "", repo = ""] = fullName.split("/");
            const base = repoBase(owner, repo);
            const none = {
              activity: [],
              ideas: [],
              week: EMPTY_WEEK,
              pulls: [],
              taste: [],
              learned: EMPTY_LEARNED,
            };
            if (!base) return none;
            // One repository GitHub will not show is left out, not the whole feed.
            const out = await loadTasks(base, get, { quick: true }).catch(() => null);
            if (!out?.ok) return none;
            const learned = learnedFrom(fullName, out.tasks, out.threads);
            return {
              activity: activityFrom(fullName, out.tasks),
              ideas: ideasFrom(fullName, out.tasks, Date.now(), out.threads),
              week: weekFrom(out.tasks, out.threads),
              pulls: waitingPulls(fullName, out.tasks, out.threads),
              taste: tasteOf(learned.liked.map((l) => l.task)),
              learned,
            };
          }),
        );
        lists.push(...batch.map((b) => b.activity));
        ideaLists.push(...batch.map((b) => b.ideas));
        weeks.push(...batch.map((b) => b.week));
        pullLists.push(...batch.map((b) => b.pulls));
        tastes.push(...batch.map((b) => b.taste));
        learnedLists.push(...batch.map((b) => b.learned));
      }
      // A team's feed keeps each repository's newest: one busy one must not hide the rest.
      return {
        ok: true,
        activity: data.repos?.length ? feedOf(lists, 150, 10) : feedOf(lists),
        ideas: inboxOf(ideaLists),
        week: addWeeks(weeks),
        pulls: pullLists.flat(),
        taste: addTastes(tastes),
        learned: addLearned(learnedLists),
        repos: names.length,
      };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/**
 * Dismisses an idea where the bot can read it: strikes its box out of the
 * bot's reply (or, `dismissed: false`, puts it back), so the next daily brief
 * does not offer it again and every device leaves it out. Only a reply of
 * the bot's that offers the idea is edited, and only what the person's own
 * token may edit: someone who can write to the repository.
 */
export const setIdeaDismissed = createServerFn({ method: "POST" })
  .validator(botIdeaInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<{ ok: true } | Failure> => {
    const busy = await overLimit("botAsk", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false, error: "That repo name is not valid." };
    try {
      const got = await githubJson(`${base}/issues/comments/${data.comment}`, token);
      const comment = got.body as { body?: string; user?: { type?: string } };
      if (got.status !== 200 || typeof comment.body !== "string")
        return { ok: false, error: "That reply of the bot's is gone." };
      const summary = readSummary(comment.body);
      if (
        comment.user?.type !== "Bot" ||
        !summary?.next?.some((t) => t.trim() === data.task.trim())
      )
        return { ok: false, error: "That reply does not offer this idea." };
      const next = data.dismissed
        ? strikeIdea(comment.body, data.task)
        : unstrikeIdea(comment.body, data.task);
      // Already as asked (or started meanwhile): nothing to change.
      if (next === null) return { ok: true };
      const saved = await githubJson(`${base}/issues/comments/${data.comment}`, token, {
        method: "PATCH",
        body: JSON.stringify({ body: next }),
      });
      if (saved.status === 403 || saved.status === 404)
        return {
          ok: false,
          error: "GitHub would not let your token edit the bot's reply: it needs write access.",
        };
      return saved.status === 200
        ? { ok: true }
        : { ok: false, error: `GitHub would not save the change (${saved.status}).` };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/** What the team's bots took from reviews of their pull requests: shown, and ignored or not. */
export type BotLessons = { ok: true; lessons: Array<Lesson & { repo: string }> } | Failure;

/**
 * The notes from reviews of the bots' pull requests that the bots keep in
 * mind (`lessons.ts`), read as each bot reads them before it changes
 * anything: the newest LESSON_PULLS of its pull requests from the last
 * LESSON_DAYS. Read when asked, not on every refresh: two requests a pull
 * request.
 */
export const botLessons = createServerFn({ method: "POST" })
  .validator(botTeamInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<BotLessons> => {
    const busy = await overLimit("bot", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const get: Get = (url) => githubJson(url, token);
    const since = new Date(Date.now() - LESSON_DAYS * 86_400_000).toISOString();
    const list = (got: { status: number; body: unknown }) =>
      got.status === 200 && Array.isArray(got.body) ? (got.body as unknown[]) : [];
    try {
      const out: Array<Lesson & { repo: string }> = [];
      const repos = [...new Set(data.repos)];
      for (let i = 0; i < repos.length; i += ACTIVITY_PARALLEL) {
        const batch = await Promise.all(
          repos.slice(i, i + ACTIVITY_PARALLEL).map(async (fullName) => {
            const [owner = "", repo = ""] = fullName.split("/");
            const base = repoBase(owner, repo);
            if (!base) return [];
            const pulls = await get(
              `${base}/pulls?state=all&sort=updated&direction=desc&per_page=50`,
            );
            if (pulls.status === 401) throw new Error("GitHub rejected the token on your account.");
            const mine = (
              list(pulls) as Array<{
                number?: number;
                head?: { ref?: string };
                updated_at?: string;
              }>
            )
              .filter(
                (p) =>
                  typeof p.number === "number" &&
                  (p.head?.ref ?? "").startsWith("aperture/") &&
                  (p.updated_at ?? "") >= since,
              )
              .slice(0, LESSON_PULLS);
            const notes = await Promise.all(
              mine.map(async (p) => {
                const [reviews, lines] = await Promise.all([
                  get(`${base}/pulls/${p.number}/reviews?per_page=100`),
                  get(`${base}/pulls/${p.number}/comments?per_page=100`),
                ]);
                return notesFrom(p.number!, list(reviews), list(lines));
              }),
            );
            return lessonsOf(notes.flat()).map((l) => ({ ...l, repo: fullName }));
          }),
        );
        out.push(...batch.flat());
      }
      return { ok: true, lessons: out };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/** Each repository's skills, and how its bot used them (`skill-usage.ts`). */
export type BotSkills = { ok: true; repos: RepoSkills[] } | Failure;

/**
 * A repository's skills and how its bot used them, with the skills suggested
 * for tasks it keeps being asked for (`skill-suggest.ts`) and its default
 * branch, where those would go (null when GitHub did not say).
 */
export type RepoSkills = {
  repo: string;
  skills: SkillUse[];
  read: number;
  suggestions: SkillSuggestion[];
  branch: string | null;
};

/** Skill files read from one repository at most. */
const MAX_SKILL_FILES = 30;

/** A path as the contents API takes it: each part encoded. */
const contentsPath = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/**
 * The repository's skills, as the agent and the bot find them
 * (`workspace/skills.ts`), on its default branch, with each file's GitHub link.
 */
export async function readSkills(base: string, get: Get): Promise<Array<Skill & { url: string }>> {
  const dir = await get(`${base}/contents/${SKILLS_DIR.replace(/\/$/, "")}`);
  if (dir.status === 401) throw new Error("GitHub rejected the token on your account.");
  if (dir.status !== 200 || !Array.isArray(dir.body)) return [];
  const entries = dir.body as Array<{ type?: string; name?: string; path?: string }>;
  const wanted = entries
    .flatMap((e) =>
      e.type === "file" && typeof e.path === "string" && /\.md$/i.test(e.path)
        ? [e.path]
        : e.type === "dir" && typeof e.path === "string"
          ? [`${e.path}/SKILL.md`]
          : [],
    )
    .filter(isSkillPath)
    .slice(0, MAX_SKILL_FILES);
  const files: Record<string, string> = {};
  const urls = new Map<string, string>();
  await Promise.all(
    wanted.map(async (path) => {
      const got = await get(`${base}/contents/${contentsPath(path)}`);
      const body = got.body as { content?: string; encoding?: string; html_url?: string } | null;
      if (got.status !== 200 || typeof body?.content !== "string" || body.encoding !== "base64")
        return;
      files[path] = fromBase64(body.content);
      if (typeof body.html_url === "string" && body.html_url.startsWith("https://github.com/"))
        urls.set(path, body.html_url);
    }),
  );
  return projectSkills(files).map((skill) => ({ ...skill, url: urls.get(skill.path) ?? "" }));
}

/**
 * The team's skills, how each bot used them, and the skills its repeated
 * tasks suggest: two requests a repository (three with a suggestion, for its
 * branch) and one a skill file. Read when the card opens, not on every refresh.
 */
export const botSkills = createServerFn({ method: "POST" })
  .validator(botTeamInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<BotSkills> => {
    const busy = await overLimit("bot", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const get: Get = (url) => githubJson(url, token);
    try {
      const out: RepoSkills[] = [];
      const repos = [...new Set(data.repos)];
      for (let i = 0; i < repos.length; i += ACTIVITY_PARALLEL) {
        const batch = await Promise.all(
          repos.slice(i, i + ACTIVITY_PARALLEL).map(async (fullName) => {
            const [owner = "", repo = ""] = fullName.split("/");
            const base = repoBase(owner, repo);
            if (!base) return null;
            const [skills, loaded] = await Promise.all([
              readSkills(base, get),
              loadTasks(base, get, { quick: true }),
            ]);
            const tasks = loaded.ok ? loaded.tasks : [];
            const suggestions = skillSuggestions(fullName, skills, tasks);
            // Where a suggestion's file goes: GitHub's new-file page needs the branch.
            const repoInfo = suggestions.length > 0 ? await get(base) : null;
            const branch =
              repoInfo?.status === 200
                ? String((repoInfo.body as { default_branch?: string }).default_branch ?? "") ||
                  null
                : null;
            return {
              repo: fullName,
              skills: skillUsage(fullName, skills, tasks),
              read: tasks.length,
              suggestions,
              branch,
            };
          }),
        );
        for (const row of batch) if (row) out.push(row);
      }
      return { ok: true, repos: out };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/**
 * Ignores a note from a review, or brings it back: a mark hidden at the end
 * of its text (`IGNORE_MARK`), so the bot leaves it out on every run and
 * every device. Only what the person's own token may edit: their own notes,
 * and on a repository they can write to, often others' line comments.
 */
export const setLessonIgnored = createServerFn({ method: "POST" })
  .validator(botLessonInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<{ ok: true } | Failure> => {
    const busy = await overLimit("botAsk", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false, error: "That repo name is not valid." };
    const url =
      data.kind === "review"
        ? `${base}/pulls/${data.pull}/reviews/${data.id}`
        : `${base}/pulls/comments/${data.id}`;
    try {
      const got = await githubJson(url, token);
      const note = got.body as { body?: string | null };
      if (got.status !== 200 || typeof note.body !== "string")
        return { ok: false, error: "That note is gone from GitHub." };
      const next = withIgnored(note.body, data.ignored);
      if (next === note.body) return { ok: true };
      const saved = await githubJson(url, token, {
        method: data.kind === "review" ? "PUT" : "PATCH",
        body: JSON.stringify({ body: next }),
      });
      if (saved.status === 403 || saved.status === 404 || saved.status === 422)
        return {
          ok: false,
          error: "GitHub lets only the note's author change it. Ask them, or edit it on GitHub.",
        };
      return saved.status === 200
        ? { ok: true }
        : { ok: false, error: `GitHub would not save the change (${saved.status}).` };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

export const askBot = createServerFn({ method: "POST" })
  .validator(botAskInput)
  .middleware([authMiddleware])
  .handler(
    async ({ data, context }): Promise<{ ok: true; number: number; url: string } | Failure> => {
      const busy = await overLimit("botAsk", context.userId);
      if (busy) return { ok: false, error: busy };
      const { accountToken, githubJson } = await github();
      const token = await accountToken(context.userId);
      if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
      const base = repoBase(data.owner, data.repo);
      if (!base) return { ok: false, error: "That repo name is not valid." };
      const task = multiLine(data.task, 4000);
      try {
        let number = data.number;
        if (!number) {
          if (!task) return { ok: false, error: "Say what the bot should do." };
          const title = oneLine(data.title || task.split("\n")[0]!, 200);
          const created = await githubJson(`${base}/issues`, token, {
            method: "POST",
            body: JSON.stringify({ title, body: task }),
          });
          if (created.status === 410)
            return { ok: false, error: "Issues are turned off in this repo." };
          if (created.status !== 201)
            return { ok: false, error: `GitHub would not open the issue (${created.status}).` };
          number = Number((created.body as { number?: number }).number);
        }
        // On a new issue the issue says it all: `/aperture` alone asks for what it says.
        const body = data.number ? `${DEFAULT_TRIGGER} ${task}`.trim() : DEFAULT_TRIGGER;
        const posted = await githubJson(`${base}/issues/${number}/comments`, token, {
          method: "POST",
          body: JSON.stringify({ body }),
        });
        if (posted.status === 404)
          return {
            ok: false,
            error: "That issue or pull request is gone, or the token cannot comment.",
          };
        if (posted.status !== 201)
          return { ok: false, error: `GitHub would not post the comment (${posted.status}).` };
        return {
          ok: true,
          number,
          url: String((posted.body as { html_url?: string }).html_url ?? ""),
        };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "Could not reach GitHub.",
        };
      }
    },
  );

const NO_WORKFLOW_SCOPE =
  "GitHub would not let this token add a workflow. A classic token needs the workflow scope; a fine-grained one needs Workflows: Read and write. Update the token in Settings, or add the file by hand.";

/** `v1` once Aperture Bot publishes it, until then its main branch. */
async function botVersion(get: Get): Promise<string> {
  const tag = await get(`${API}/repos/hankaws/aperture-bot/git/ref/tags/v1`);
  return tag.status === 200 ? "v1" : "main";
}

type Call = (
  url: string,
  init?: { method?: string; body?: string },
) => Promise<{ status: number; body: unknown }>;

/**
 * Writes the bot's workflow on a new branch and opens a pull request for it;
 * merging is left to people. `sha` is the file's current blob, to replace it.
 */
async function proposeWorkflow(
  call: Call,
  base: string,
  change: {
    content: string;
    sha?: string;
    branch: string;
    message: string;
    title: string;
    body: string;
  },
): Promise<{ ok: true; url: string } | Failure> {
  const repo = await call(base);
  if (repo.status !== 200)
    return { ok: false, error: "Repo not found, or the token cannot see it." };
  const defaultBranch = String((repo.body as { default_branch?: string }).default_branch ?? "main");
  const head = await call(`${base}/git/ref/heads/${encodeURIComponent(defaultBranch)}`);
  const sha = (head.body as { object?: { sha?: string } }).object?.sha;
  if (head.status !== 200 || !sha) return { ok: false, error: `Could not read ${defaultBranch}.` };

  let branch = change.branch;
  let made = await call(`${base}/git/refs`, {
    method: "POST",
    body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
  });
  if (made.status === 422) {
    branch = `${change.branch}-${Date.now().toString(36)}`;
    made = await call(`${base}/git/refs`, {
      method: "POST",
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha }),
    });
  }
  if (made.status === 403 || made.status === 404)
    return { ok: false, error: "This token cannot push to that repo." };
  if (made.status !== 201)
    return { ok: false, error: `GitHub would not make a branch (${made.status}).` };

  const dropBranch = () =>
    call(`${base}/git/refs/heads/${encodeURIComponent(branch)}`, { method: "DELETE" }).catch(
      () => undefined,
    );
  const file = await call(`${base}/contents/${WORKFLOW_PATH}`, {
    method: "PUT",
    body: JSON.stringify({
      message: change.message,
      content: Buffer.from(change.content).toString("base64"),
      branch,
      ...(change.sha ? { sha: change.sha } : {}),
    }),
  });
  if (file.status === 403 || file.status === 404) {
    await dropBranch();
    return { ok: false, error: NO_WORKFLOW_SCOPE };
  }
  if (file.status === 409 || (file.status === 422 && !change.sha)) {
    await dropBranch();
    return { ok: false, error: `${WORKFLOW_PATH} changed or is already there. Check again.` };
  }
  if (file.status !== 201 && file.status !== 200) {
    await dropBranch();
    return { ok: false, error: `GitHub would not write the workflow (${file.status}).` };
  }
  const pull = await call(`${base}/pulls`, {
    method: "POST",
    body: JSON.stringify({
      title: change.title,
      head: branch,
      base: defaultBranch,
      body: change.body,
    }),
  });
  if (pull.status !== 201)
    return {
      ok: false,
      error: `The workflow is on ${branch}, but GitHub would not open the pull request (${pull.status}).`,
    };
  return { ok: true, url: String((pull.body as { html_url?: string }).html_url ?? "") };
}

/** Adds the workflow on a branch and opens a pull request for it. Merging it is left to people. */
export const setUpBot = createServerFn({ method: "POST" })
  .validator(botSetupInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<{ ok: true; url: string } | Failure> => {
    const busy = await overLimit("botAsk", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false, error: "That repo name is not valid." };
    const call: Call = (url, init) => githubJson(url, token, init);
    try {
      return await proposeWorkflow(call, base, {
        content: workflowFile(data.provider, await botVersion((url) => call(url))),
        branch: "aperture-bot-setup",
        message: "Add Aperture Bot",
        title: "Add Aperture Bot",
        body: [
          "Adds the [Aperture Bot](https://aperturesais.grok.me/bot) workflow: comment `/aperture` and a task on an issue or a pull request, and it opens a pull request only when Aperture Agent Check finds nothing red.",
          "",
          "Before it can work, in this repository's Settings:",
          "",
          `- [ ] Secrets and variables, Actions: add the model key as \`${PROVIDER_SECRET[data.provider]}\`.`,
          '- [ ] Actions, General, Workflow permissions: tick "Allow GitHub Actions to create and approve pull requests".',
          "",
          "Opened from Aperture's Bot page.",
        ].join("\n"),
      });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/** What a set of jobs does, in words, for the pull request that sets them. */
function jobsText(jobs: Jobs): string[] {
  const lines: string[] = [];
  if (jobs.label)
    lines.push(
      "- **The `aperture` label**: added to an issue by someone who can write, the bot does what the issue says.",
    );
  if (jobs.scheduled === "fix-ci")
    lines.push(
      `- **On the schedule** (\`${jobs.cron ?? NIGHTLY}\`, UTC): fix whatever is red on the default branch. Nothing when it is green, or while the last fix waits for review.`,
    );
  else if (jobs.scheduled === "look-over")
    lines.push(
      jobs.autoBrief
        ? `- **A daily brief** (\`${jobs.cron ?? NIGHTLY}\`, UTC) on its own issue: what needs you (CI, pull requests waiting, quiet issues) and up to five ideas from reading the code. Its first idea from the code is done at once (\`always-allow: brief\`), one pull request at a time and only when Aperture Agent Check is clear; ideas naming an issue wait for a tick.`
        : `- **A daily brief** (\`${jobs.cron ?? NIGHTLY}\`, UTC) on its own issue: what needs you (CI, pull requests waiting, quiet issues) and up to five ideas from reading the code. It changes nothing; an idea is done only when someone ticks or sends it.`,
    );
  else if (jobs.scheduled)
    lines.push(
      `- **On the schedule** (\`${jobs.cron ?? NIGHTLY}\`, UTC): ${jobs.scheduled.split("\n")[0]}`,
    );
  if (jobs.pulls)
    lines.push(
      "- **Every pull request**: on each push to a pull request from this repository, Aperture Agent Check runs and its report is kept in one comment, updated on each push. It changes nothing, and needs no model key.",
    );
  if (jobs.review)
    lines.push(
      "- **Review every pull request**: on each push to a pull request from this repository, the bot comments on the lines of likely bugs (only what it is at least 80% sure of) and replies with their fixes to tick. It changes nothing, and uses the model key.",
    );
  if (jobs.issues)
    lines.push(
      "- **Every new issue**: the bot reads it and the code, and replies with what it would do, with a box to tick to have it done. It changes nothing; at most `daily-limit` (20) such replies a day.",
    );
  if (jobs.red.length)
    lines.push(
      jobs.autoRed
        ? `- **A red run on the default branch** of ${jobs.red.map((name) => `\`${name}\``).join(", ")}: the bot explains why on its own issue and fixes it at once (\`always-allow: red\`), opening a pull request only when Aperture Agent Check is clear.`
        : `- **A red run on the default branch** of ${jobs.red.map((name) => `\`${name}\``).join(", ")}: the bot explains why on its own issue, with a box to tick to have it fixed. It changes nothing until someone ticks it.`,
    );
  if (jobs.follow)
    lines.push(
      '- **Its own threads**: a reply to one of the bot\'s replies, from whoever it answered (anyone who can write, on threads the bot started), needs no `/aperture`. "Yes" or "do the second one" does that suggestion; anything else is answered, changing nothing.',
    );
  if (jobs.slack)
    lines.push(
      `- **Slack**: the daily brief, a red run it explained, and a pull request it opened unasked are posted to Slack too, through the incoming webhook in the \`${SLACK_SECRET}\` secret. Add the secret before merging, or nothing is posted.`,
    );
  return lines.length ? lines : ["- None: the bot answers `/aperture` comments only."];
}

/** The names of the repository's workflows other than the bot's, for `workflow_run` to watch. */
async function otherWorkflows(call: Call, base: string): Promise<string[]> {
  const res = await call(`${base}/actions/workflows?per_page=100`);
  if (res.status !== 200) throw new Error("Could not list this repository's workflows.");
  const list = (
    res.body as { workflows?: Array<{ name?: unknown; path?: unknown; state?: unknown }> }
  ).workflows;
  const names = (list ?? [])
    .filter((w) => w.path !== WORKFLOW_PATH && w.state === "active")
    .map((w) => (typeof w.name === "string" ? w.name.replace(/[\n"]/g, "").trim() : ""))
    .filter((name) => name && name.toLowerCase() !== "aperture bot");
  return [...new Set(names)].slice(0, 20);
}

/** The bot's workflow at WORKFLOW_PATH, with its blob for replacing it. */
async function readWorkflow(
  call: Call,
  base: string,
): Promise<{ ok: true; text: string; sha?: string } | Failure> {
  const current = await call(`${base}/contents/${WORKFLOW_PATH}`);
  const file = current.body as { content?: string; sha?: string };
  if (current.status === 404 || typeof file.content !== "string")
    return {
      ok: false,
      error: `The bot's workflow is not at ${WORKFLOW_PATH}, so the page cannot change it. Change it by hand: see the bot's README.`,
    };
  return { ok: true, text: fromBase64(file.content), sha: file.sha };
}

/** A repository's daily brief, as the Automation view shows it. */
export type TeamBriefRow = {
  repo: string;
  /** `missing`: no bot workflow at its path, so the page cannot change it. */
  state: BriefState | "missing";
  note: string | null;
};

/** Reads each of the team's repositories' bot workflow: where its daily brief stands. */
export const botTeamBriefs = createServerFn({ method: "POST" })
  .validator(botTeamInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<{ ok: true; rows: TeamBriefRow[] } | Failure> => {
    const busy = await overLimit("bot", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const call: Call = (url, init) => githubJson(url, token, init);
    const repos = [...new Set(data.repos)];
    const rows: TeamBriefRow[] = [];
    for (let i = 0; i < repos.length; i += ACTIVITY_PARALLEL) {
      const batch = await Promise.all(
        repos.slice(i, i + ACTIVITY_PARALLEL).map(async (repo): Promise<TeamBriefRow> => {
          const [owner = "", name = ""] = repo.split("/");
          const base = repoBase(owner, name);
          const missing = {
            repo,
            state: "missing" as const,
            note: `No bot workflow at ${WORKFLOW_PATH}`,
          };
          if (!base) return missing;
          const read = await readWorkflow(call, base).catch(() => null);
          if (!read?.ok) return missing;
          const use = workflowUse(read.text);
          if (!use.uses) return missing;
          const state = briefState(use.jobs);
          return { repo, state, note: state === "other" ? otherJob(use.jobs) : null };
        }),
      );
      rows.push(...batch);
    }
    return { ok: true, rows };
  });

/** The team-wide switch's branch, so a second switch finds the first's pull request. */
const TEAM_BRIEF_BRANCH = "aperture-bot-brief";

/** What the team-wide switch did on one repository: a pull request, or why not. */
export type TeamBriefResult =
  /** `waiting`: the pull request was already open from an earlier switch, not opened again. */
  | { repo: string; url: string; waiting?: true }
  | { repo: string; skip: string }
  | { repo: string; error: string };

/**
 * The team-wide switch: on each repository, a pull request that makes the
 * daily brief do its top idea without asking (on), or only suggest (off),
 * keeping every other job and setting. Merging is left to people.
 */
export const setTeamBrief = createServerFn({ method: "POST" })
  .validator(botTeamBriefInput)
  .middleware([authMiddleware])
  .handler(
    async ({ data, context }): Promise<{ ok: true; results: TeamBriefResult[] } | Failure> => {
      const busy = await overLimit("botAsk", context.userId);
      if (busy) return { ok: false, error: busy };
      const { accountToken, githubJson } = await github();
      const token = await accountToken(context.userId);
      if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
      const call: Call = (url, init) => githubJson(url, token, init);
      const results: TeamBriefResult[] = [];
      // One at a time: each is a few writes, and GitHub slows bursts of them.
      for (const repo of [...new Set(data.repos)]) {
        const [owner = "", name = ""] = repo.split("/");
        const base = repoBase(owner, name);
        if (!base) {
          results.push({ repo, error: "That repo name is not valid." });
          continue;
        }
        try {
          const read = await readWorkflow(call, base);
          if (!read.ok) {
            results.push({ repo, skip: `No bot workflow at ${WORKFLOW_PATH}` });
            continue;
          }
          const use = workflowUse(read.text);
          const change = use.uses ? withTeamBrief(use.jobs, data.on) : { skip: "Not set up" };
          if ("skip" in change) {
            results.push({ repo, skip: change.skip });
            continue;
          }
          const next = withJobs(read.text, change.jobs);
          if (!next || next === read.text) {
            results.push({ repo, skip: data.on ? "Already on" : "Already off" });
            continue;
          }
          // An earlier switch's pull request still open: that one, not a second.
          const open = await call(
            `${base}/pulls?state=open&head=${encodeURIComponent(`${owner}:${TEAM_BRIEF_BRANCH}`)}`,
          );
          const waiting = Array.isArray(open.body)
            ? (open.body as Array<{ html_url?: string }>)[0]?.html_url
            : undefined;
          if (open.status === 200 && waiting) {
            results.push({ repo, url: waiting, waiting: true });
            continue;
          }
          const opened = await proposeWorkflow(call, base, {
            content: next,
            sha: read.sha,
            branch: TEAM_BRIEF_BRANCH,
            message: data.on
              ? "Aperture Bot: do the daily brief's top idea without asking"
              : "Aperture Bot: the daily brief only suggests",
            title: data.on
              ? "Aperture Bot: do the daily brief's top idea without asking"
              : "Aperture Bot: the daily brief only suggests",
            body: [
              data.on
                ? "Turns on [Aperture Bot](https://aperturesais.grok.me/bot)'s daily brief doing its top idea without asking (`always-allow: brief`): each brief's first idea from the code becomes a pull request at once, one at a time, and only when Aperture Agent Check is clear. Ideas naming an issue still wait for a tick."
                : "The daily brief goes back to only suggesting: its ideas wait for a tick.",
              "",
              "The bot's standing jobs after this:",
              "",
              ...jobsText(change.jobs),
              "",
              "The rest of the bot's settings are kept. Opened from Aperture's Bot page, for every repository of the team at once.",
            ].join("\n"),
          });
          results.push(opened.ok ? { repo, url: opened.url } : { repo, error: opened.error });
        } catch (error) {
          results.push({
            repo,
            error: error instanceof Error ? error.message : "Could not reach GitHub.",
          });
        }
      }
      return { ok: true, results };
    },
  );

/** Opens a pull request that sets the bot's standing jobs, keeping the rest of its workflow. */
export const setBotJobs = createServerFn({ method: "POST" })
  .validator(botJobsInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<{ ok: true; url: string } | Failure> => {
    const busy = await overLimit("botAsk", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false, error: "That repo name is not valid." };
    const call: Call = (url, init) => githubJson(url, token, init);
    const scheduled = data.scheduled ? cleanScheduled(data.scheduled).trim() : "";
    try {
      // The workflows to watch are read here, never taken from the page: the bot's own is left out.
      const red = data.red ? await otherWorkflows(call, base) : [];
      if (data.red && red.length === 0)
        return { ok: false, error: "This repository has no other workflow to watch." };
      const jobs: Jobs = {
        label: data.label,
        scheduled: scheduled || null,
        cron: scheduled ? (data.weekly ? WEEKLY : NIGHTLY) : null,
        pulls: data.pulls ?? false,
        review: data.review ?? false,
        issues: data.issues ?? false,
        red,
        autoRed: Boolean(data.autoRed) && red.length > 0,
        autoBrief: Boolean(data.autoBrief) && scheduled === "look-over",
        follow: data.follow ?? false,
        slack: data.slack ?? false,
      };
      const read = await readWorkflow(call, base);
      if (!read.ok) return read;
      const { text, sha } = read;
      const next = withJobs(text, jobs);
      if (!next) return { ok: false, error: `${WORKFLOW_PATH} does not use Aperture Bot.` };
      if (next === text) return { ok: false, error: "The workflow already has these jobs." };
      return await proposeWorkflow(call, base, {
        content: next,
        sha,
        branch: "aperture-bot-jobs",
        message: "Aperture Bot: set its standing jobs",
        title: "Aperture Bot: standing jobs",
        body: [
          "Sets [Aperture Bot](https://aperturesais.grok.me/bot)'s standing jobs. Each runs on this repository's runner; a job that changes code uses its model key, and opens a pull request only when Aperture Agent Check finds nothing red.",
          "",
          ...jobsText(jobs),
          "",
          "The rest of the bot's settings are kept. Opened from Aperture's Bot page.",
        ].join("\n"),
      });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

/**
 * Opens a pull request that has the bot post, commit and open pull requests
 * as the repository's own GitHub App (or, off, as the workflow again),
 * keeping its jobs and every other setting.
 */
export const setBotApp = createServerFn({ method: "POST" })
  .validator(botAppInput)
  .middleware([authMiddleware])
  .handler(async ({ data, context }): Promise<{ ok: true; url: string } | Failure> => {
    const busy = await overLimit("botAsk", context.userId);
    if (busy) return { ok: false, error: busy };
    const { accountToken, githubJson } = await github();
    const token = await accountToken(context.userId);
    if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
    const base = repoBase(data.owner, data.repo);
    if (!base) return { ok: false, error: "That repo name is not valid." };
    const call: Call = (url, init) => githubJson(url, token, init);
    try {
      const read = await readWorkflow(call, base);
      if (!read.ok) return read;
      const use = workflowUse(read.text);
      const next = withJobs(read.text, use.jobs, data.on);
      if (!next) return { ok: false, error: `${WORKFLOW_PATH} does not use Aperture Bot.` };
      if (next === read.text)
        return {
          ok: false,
          error: data.on ? "It already posts as its app." : "It already posts as the workflow.",
        };
      return await proposeWorkflow(call, base, {
        content: next,
        sha: read.sha,
        branch: "aperture-bot-app",
        message: data.on
          ? "Aperture Bot: post as its own GitHub App"
          : "Aperture Bot: post as the workflow",
        title: data.on
          ? "Aperture Bot: post as its own GitHub App"
          : "Aperture Bot: post as the workflow again",
        body: (data.on
          ? [
              "Has [Aperture Bot](https://aperturesais.grok.me/bot) comment, commit and open pull requests as this repository's own GitHub App, with its name and avatar. Pull requests it opens then start CI, which they do not with the workflow's token.",
              "",
              "Before merging:",
              "",
              `- [ ] The app is installed on this repository, with Contents, Issues and Pull requests: read and write.`,
              `- [ ] Secrets and variables, Actions, Variables: \`${APP_ID_VARIABLE}\` is the app's ID.`,
              `- [ ] Secrets and variables, Actions, Secrets: \`${APP_KEY_SECRET}\` is a private key generated on the app's page.`,
            ]
          : [
              "Has Aperture Bot post as the workflow (`github-actions[bot]`) again, instead of its own GitHub App.",
            ]
        )
          .concat(["", "Its jobs and other settings are kept. Opened from Aperture's Bot page."])
          .join("\n"),
      });
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "Could not reach GitHub.",
      };
    }
  });

export type BotChatReply =
  | {
      ok: true;
      reply: string;
      proposals: Proposal[];
      looked: string[];
      /** Lines the reply offers to remember, waiting for the person's yes (`memory.ts`). */
      memories: Memory[];
      /** A slow answer, or a certificate about to expire. Not part of the reply. */
      aside?: string;
    }
  /** `other`: another model they saved a key for, to offer. It has been sent nothing. */
  | (Failure & { other?: ProviderId });

/** What a chat turn reports as it goes, for `botChat`'s stream. */
type Live = {
  onText: (text: string) => void;
  onLook: (line: string) => void;
  signal?: AbortSignal;
};

/**
 * One turn of the chat with a bot about a repository. The model is the
 * person's own (their key or endpoint, never a recording: a replay cannot
 * answer about a real repository), it reads GitHub with their token, and it
 * can only propose tasks; sending one is `askBot`. With `live`, its text and
 * lookups are passed on as they happen.
 */
async function chatTurn(
  userId: string,
  data: {
    owner: string;
    repo: string;
    botId?: string;
    turns: ChatTurn[];
    /** Pictures and text files attached to the newest message, as sent: checked here. */
    images?: unknown;
    files?: unknown;
    /** Another saved model than the bot's, for this answer: the person pressed for it. */
    provider?: ProviderId;
    /** `enterprise_spec_only` asks for Enterprise spec-only mode (`privacy-mode.ts`). */
    privacyMode?: unknown;
  },
  live?: Live,
): Promise<BotChatReply> {
  const busy = await overLimit("botChat", userId);
  if (busy) return { ok: false, error: busy };
  const { validImages } = await import("@/lib/agent/images");
  const { validFiles } = await import("@/lib/bot/attachments");
  const images = validImages(data.images);
  if ("error" in images) return { ok: false, error: images.error };
  const files = validFiles(data.files);
  if ("error" in files) return { ok: false, error: files.error };
  // Enterprise spec-only mode: attached files are company text to withhold; GitHub reads are tool results.
  const { PrivacyScope } = await import("@/lib/security/privacy-mode.server");
  PrivacyScope.enter({
    mode: PrivacyScope.modeFor(data.privacyMode),
    company: files.files.map((file) => file.text),
  });
  const { accountToken, githubJson } = await github();
  const token = await accountToken(userId);
  if (!token) return { ok: false, error: "Connect GitHub first, in Settings." };
  const base = repoBase(data.owner, data.repo);
  if (!base) return { ok: false, error: "That repo name is not valid." };
  const repo = `${data.owner}/${data.repo}`;
  // A bot of the person's own team brings its name, how they asked it to work, and its model.
  const bot = data.botId
    ? await (await import("@/lib/bot/team.server")).botFor(userId, data.botId, repo)
    : null;
  const { recordAgentRun } = await import("@/lib/billing/api");
  const { chatModel, otherModel } = await import("@/lib/bot/model-fallback.server");
  const model = await chatModel(userId, bot?.model || null, data.provider);
  if (!model.ok) return model;
  const { resolved, note } = model;
  const { complete, completeStreaming } = await import("@/lib/agent/complete.server");
  const cfg = {
    provider: resolved.provider,
    apiKey: resolved.apiKey,
    base: resolved.base,
    model: resolved.model,
  };
  const get: Get = (url) => githubJson(url, token);
  const must = async (url: string) => {
    const got = await get(url);
    if (got.status !== 200) throw new Error(`GitHub returned ${got.status}`);
    return got.body;
  };
  const lookups: BotChatGithub = {
    listOpen: async () => {
      const items = await must(`${base}/issues?state=open&sort=updated&direction=desc&per_page=40`);
      return openText(Array.isArray(items) ? items : []);
    },
    readThread: async (n) => {
      const issue = await get(`${base}/issues/${n}`);
      if (issue.status === 404) return `There is no issue or pull request #${n}.`;
      if (issue.status !== 200) throw new Error(`GitHub returned ${issue.status}`);
      // GitHub lists comments oldest first: the newest are on the last page.
      const total = Number((issue.body as { comments?: unknown }).comments) || 0;
      const last = Math.max(1, Math.ceil(total / 100));
      const pages = await Promise.all(
        (last > 1 ? [last - 1, last] : [1]).map((page) =>
          get(`${base}/issues/${n}/comments?per_page=100&page=${page}`),
        ),
      );
      const comments = pages.flatMap((p) => (Array.isArray(p.body) ? p.body : []));
      return threadText(issue.body, comments);
    },
    ciStatus: async () => {
      const repo = (await must(base)) as { default_branch?: string };
      const branch = repo.default_branch ?? "main";
      const head = (await must(`${base}/branches/${encodeURIComponent(branch)}`)) as {
        commit?: { sha?: string };
      };
      const sha = head.commit?.sha ?? "";
      if (!sha) return `Could not read the head of ${branch}.`;
      const [runs, statuses] = await Promise.all([
        get(`${base}/commits/${sha}/check-runs?per_page=50`),
        get(`${base}/commits/${sha}/status`),
      ]);
      const { checks } = checksFromGithub(
        runs.status === 200 ? runs.body : null,
        statuses.status === 200 ? statuses.body : null,
      );
      return ciText(branch, sha, checks);
    },
    botTasks: async () => {
      const out = await loadTasks(base, get);
      if (!out.ok) throw new Error(out.error);
      return tasksText(out.tasks);
    },
    pullFiles: async (n) => {
      const files = await get(`${base}/pulls/${n}/files?per_page=100`);
      if (files.status === 404) return `There is no pull request #${n}.`;
      if (files.status !== 200) throw new Error(`GitHub returned ${files.status}`);
      return filesText(n, Array.isArray(files.body) ? files.body : []);
    },
    releases: async () => {
      const [releases, tags] = await Promise.all([
        get(`${base}/releases?per_page=10`),
        get(`${base}/tags?per_page=20`),
      ]);
      return releasesText(
        releases.status === 200 && Array.isArray(releases.body) ? releases.body : [],
        tags.status === 200 && Array.isArray(tags.body) ? tags.body : [],
      );
    },
    lessons: async () => {
      const info = await get(base);
      if (info.status !== 200) return "";
      const branch = String((info.body as { default_branch?: string }).default_branch ?? "main");
      const file = await get(
        `${base}/contents/.aperture/lessons.md?ref=${encodeURIComponent(branch)}`,
      );
      if (file.status !== 200) return "";
      const body = file.body as { content?: string };
      if (typeof body.content !== "string") return "";
      return Buffer.from(body.content.replace(/\n/g, ""), "base64").toString("utf8");
    },
  };
  let modelStarted = false;
  try {
    // A team bot of the person's own remembers what they kept: none for an unsaved one.
    const store = bot ? await import("@/lib/bot/memory-store") : null;
    const q = bot
      ? await (await import("@/lib/bot/memory.server")).memoryQuery().catch(() => null)
      : null;
    const known =
      bot && store && q ? await store.listMemories(q, userId, bot.id).catch(() => null) : null;
    const { teammateLine } = await import("@/lib/bot/chat");
    const roster = bot
      ? await (await import("@/lib/bot/team.server")).listBotsFor(userId).catch(() => [])
      : [];
    const teammates = roster
      .filter((other) => other.id !== bot?.id && other.repo.toLowerCase() === repo.toLowerCase())
      .map((other) => ({ name: other.name, line: teammateLine(other.personality) }))
      .filter((other) => other.line)
      .slice(0, 6);
    const { asideFrom, watchCert } = await import("@/lib/security/cert-left.server");
    const { openaiCompatBase } = await import("@/lib/agent/complete.server");
    const host =
      resolved.base || (resolved.provider === "custom" ? "" : openaiCompatBase(resolved.provider));
    const cert = watchCert(host || undefined);
    const started = Date.now();
    const out = await runBotChat(
      repo,
      data.turns,
      (messages, useTools, tools) => {
        modelStarted = true;
        return live
          ? completeStreaming(
              cfg,
              messages,
              useTools,
              // Each step anew: what was written before a lookup is dropped, the note with it.
              noteFirst(note, live.onText, live.signal),
              live.signal,
              tools,
            )
          : complete(cfg, messages, useTools, undefined, tools);
      },
      lookups,
      undefined,
      bot ? { name: bot.name, instructions: bot.personality } : null,
      known,
      live?.onLook,
      { images: images.images, files: files.files },
      teammates,
      live?.signal,
    );
    await recordAgentRun(userId, resolved.hosted, resolved.cents);
    if (live?.signal?.aborted) return { ok: false, error: "Stopped." };
    const { text, proposed } = replyMemories(out.reply);
    const memories =
      bot && store && q && known && proposed.length
        ? await store.proposeMemories(q, userId, bot.id, proposed).catch(() => [])
        : [];
    const aside = await asideFrom(Date.now() - started, cert);
    const reply = note ? `${note}\n\n${text || "Noted."}` : text || "Noted.";
    return {
      ok: true,
      reply,
      proposals: out.proposals,
      looked: out.looked,
      memories,
      ...(aside ? { aside } : {}),
    };
  } catch (error) {
    const failed = { ok: false as const, error: failureLine(error, "The model could not answer.") };
    if (live?.signal?.aborted) {
      // Stopped partway: the model worked until then, so it counts as a run.
      if (modelStarted)
        await recordAgentRun(userId, resolved.hosted, resolved.cents).catch(() => {});
      return failed;
    }
    const pictures = images.images.length > 0;
    const other = await otherModel(userId, error, model, pictures).catch(() => null);
    return { ...failed, ...(other ? { other } : {}) };
  }
}

/**
 * What `botChat` streams: the answer's text as the model writes it, each
 * lookup as it starts (the text before it was not the answer, and is
 * dropped), and last the whole reply, as one turn always ends.
 */
export type BotChatEvent =
  | { type: "text"; text: string }
  | { type: "look"; line: string }
  | { type: "done"; reply: BotChatReply };

/**
 * One turn of the chat with a bot, streamed (`BotChatEvent`). Stopped by
 * the person (the request aborted), the model call stops too.
 */
export const botChat = createServerFn({ method: "POST" })
  .validator(botChatInput)
  .middleware([authMiddleware])
  .handler(async function* ({ data, context }): AsyncGenerator<BotChatEvent> {
    const { getRequest } = await import("@tanstack/react-start/server");
    const signal = getRequest()?.signal;
    const events = channel<BotChatEvent>();
    const turn = chatTurn(context.userId, data, {
      onText: (text) => events.push({ type: "text", text }),
      onLook: (line) => events.push({ type: "look", line }),
      signal,
    })
      .catch((error: unknown): BotChatReply => ({
        ok: false,
        error: failureLine(error, "The model could not answer."),
      }))
      .then((reply) => {
        events.push({ type: "done", reply });
        events.close();
      });
    yield* events;
    await turn;
  });
