/**
 * Runtime shapes for every server function's input.
 *
 * A server function is a public endpoint: its TypeScript type says what the
 * editor sends, not what arrives. These schemas reject anything else before a
 * handler runs. Handlers still apply their own rules (allowed hosts, sizes,
 * what a token looks like); a schema only guarantees the types those rules
 * assume. Nested agent structures the loop normalises itself are checked as
 * the right kind of container, not re-described field by field.
 */
import { z } from "zod";
import { MAX_OPTION, MAX_TICKET } from "../acp/permission.ts";
import type { BrowserRuns } from "../agent/browser-handoff.ts";
import { SECOND_SOURCES } from "../agent/second-model.ts";
import { EVENTS, type CountEvent } from "../event-counts.ts";
import { MASCOT_BODIES, MASCOT_COLORS, MASCOT_FACES, type MascotColor } from "../bot/mascot.ts";
import { BOT_ALLOW, BOT_ID, BOT_MODELS, REPO_FULL_NAME } from "../bot/team.ts";
import { CHAT_ID } from "../bot/my-bot.ts";
import { GIVEN_ROLES } from "../billing/team-roles.ts";
import type { WorkerSpec } from "../agent/crew.ts";
import { isRecord } from "../guards.ts";
import { MAX_ARGS } from "../mcp/call.ts";
import type { AgentInput } from "../agent/types.ts";
import type { GithubChange } from "../github/roundtrip.ts";
import type { GithubReviewComment } from "../github/review.ts";
import type { Spot } from "../workspace/lessons.ts";
import type { PlanEntry, ProposedEdit } from "../workspace/types.ts";

/** A list of objects the handler normalises itself. */
function objects<T>() {
  return z.custom<T[]>(
    (value) => Array.isArray(value) && value.every(isRecord),
    "Expected a list of objects.",
  );
}

/** An object the handler normalises itself. */
function object<T>() {
  return z.custom<T>(isRecord, "Expected an object.");
}

const text = (max: number) => z.string().max(max);
const strings = (max: number) => z.array(z.string()).max(max);

export const PROVIDERS = ["grok", "openai", "anthropic", "gemini", "deepseek"] as const;

export const idInput = text(200).min(1);
/** Job history is scoped to the active project, or null for the local workspace. */
export const jobListInput = z.object({
  projectId: z
    .string()
    .regex(/^prj_[a-zA-Z0-9_-]{1,64}$/)
    .nullable(),
});
/** The same list again: a job this browser has already, by its mark, is not sent a second time. */
export const jobPollInput = jobListInput.extend({
  known: z
    .array(z.object({ id: text(200).min(1), mark: text(64) }))
    .max(100)
    .optional(),
});
export const jobCancelInput = z.object({
  id: text(200).min(1),
  projectId: z
    .string()
    .regex(/^prj_[a-zA-Z0-9_-]{1,64}$/)
    .nullable(),
});
export const planInput = z.enum(["hobby", "pro", "team"]);
export const checkoutInput = z.object({
  plan: z.enum(["pro", "team"]),
  period: z.enum(["monthly", "yearly"]),
});
// An equality check against the authenticated session, never an authority to choose an owner.
export const polarPortalInput = z.object({ expectedUserId: text(128).min(1) });
export const polarCheckoutInput = polarPortalInput.extend({
  plan: z.enum(["pro", "team"]),
  successUrl: text(500).optional(),
  returnUrl: text(500).optional(),
});
/** Phase 7.5 team org seat management. Handlers apply the seat and name rules. */
export const teamOrgCreateInput = z.object({
  name: text(200).optional(),
  seats: z.number().int().optional(),
});
export const teamOrgMemberInput = z.object({
  member: text(320).min(1),
  role: z.enum(GIVEN_ROLES).optional(),
});
export const teamOrgRoleInput = z.object({
  member: text(320).min(1),
  role: z.enum(GIVEN_ROLES),
});
export const teamOrgHandOverInput = z.object({ member: text(320).min(1) });
export const teamOrgSeatsInput = z.object({ seats: z.number().int() });
export const teamOrgNameInput = z.object({ name: text(200).min(1) });
export const teamOrgEventsInput = z.object({ before: z.number().int().positive().optional() });
export const providerInput = z.enum(PROVIDERS);
export const modelSourceInput = z.enum(["hosted", "custom", "local", ...PROVIDERS]);

export const providerKeyInput = z.object({ provider: providerInput, key: text(1000) });
/** A saved key, or the custom endpoint, to test with one tiny request (`billing/model-test.ts`). */
export const modelTestInput = z.object({ source: z.enum(["custom", ...PROVIDERS]) });
export const customEndpointInput = z.object({
  base: text(500),
  model: text(200),
  key: text(1000).optional(),
  clearKey: z.boolean().optional(),
});
/** A custom endpoint's base, to list the models it offers (`billing/list-models.api.ts`). */
export const listModelsInput = z.object({
  base: text(500),
  key: text(1000).optional(),
});
export const sessionCapInput = z.object({
  on: z.boolean(),
  turns: z.number().finite(),
  cents: z.number().finite(),
});

const githubToken = text(255).optional();
const repoName = text(100);

export const githubImportInput = z.object({ url: text(500), token: githubToken });
export const githubListInput = z.object({ token: githubToken });
export const githubSaveTokenInput = z.object({ token: text(255) });
export const githubPublishInput = z.object({
  token: githubToken,
  owner: repoName,
  repo: repoName,
  branch: text(255),
  baseSha: text(64),
  mode: z.enum(["commit", "pr"]),
  message: text(2000),
  /** The new pull request's description: the review receipt (workspace/receipt.ts), when it was ticked. */
  body: text(20000).optional(),
  changes: z
    .array(
      z.union([
        z.object({ path: text(1000), content: z.string() }),
        z.object({ path: text(1000), deleted: z.literal(true) }),
      ]),
    )
    .max(5000)
    .transform((rows) => rows as GithubChange[]),
});

export const openAgentCheckInput = z.object({
  owner: repoName,
  repo: repoName,
  branch: text(200),
  install: z.union([
    z.object({ manager: z.enum(["npm", "pnpm", "yarn", "bun"]), locked: z.boolean() }),
    z.null(),
  ]),
});

export const githubReviewInput = z.object({
  token: githubToken,
  owner: repoName,
  repo: repoName,
  pull: z.number().finite(),
  sha: text(64),
  body: text(65536),
  comments: objects<GithubReviewComment>(),
});
export const githubChecksInput = z.object({
  token: githubToken,
  owner: repoName,
  repo: repoName,
  sha: text(64),
});
export const botRepoInput = z.object({ owner: repoName, repo: repoName });
/** A deny in `.aperture/bot.json`, allowed or kept by a pull request on the default branch. */
export const botRulePullInput = z.object({
  owner: repoName,
  repo: repoName,
  intent: z.enum(["allow", "keep"]),
  action: z.enum([
    "reply",
    "open-pr",
    "push",
    "fix-red",
    "do-brief",
    "comment",
    "slack",
    "sandbox",
  ]),
  initiator: z.enum(["person", "tick", "schedule", "always-allow", "*"]),
});
/** Strikes an idea out of the bot's reply on GitHub, or puts its box back (`struck.ts`). */
export const botIdeaInput = z.object({
  owner: repoName,
  repo: repoName,
  comment: z.number().int().positive(),
  task: text(1_000),
  dismissed: z.boolean(),
});
/** A note from a review of one of the bot's pull requests, ignored by the bot or brought back. */
export const botLessonInput = z.object({
  owner: repoName,
  repo: repoName,
  pull: z.number().int().positive(),
  kind: z.enum(["review", "line"]),
  id: z.number().int().positive(),
  ignored: z.boolean(),
});
export const botAskInput = z.object({
  owner: repoName,
  repo: repoName,
  number: z.number().int().positive().optional(),
  title: text(256).optional(),
  task: text(4000),
});
const botId = z.string().regex(BOT_ID);
export const botChatInput = z.object({
  owner: repoName,
  repo: repoName,
  /** The bot of the person's team being talked to: its name and instructions shape the chat. */
  botId: botId.optional(),
  turns: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: text(20_000) }))
    .min(1)
    .max(60),
  /** Pictures attached to the newest message: checked again by the handler (`agent/images.ts`). */
  images: z.array(z.custom<Record<string, unknown>>(isRecord)).max(3).optional(),
  /** Text files attached to the newest message: checked again by the handler (`bot/attachments.ts`). */
  files: z
    .array(z.object({ name: z.string().max(200), text: z.string().max(20_000) }))
    .max(3)
    .optional(),
  /** Another saved model than the chosen one, for this answer: the person pressed for it. */
  provider: providerInput.optional(),
  /** `enterprise_spec_only` asks for Enterprise spec-only mode (`privacy-mode.ts`). */
  privacyMode: z.string().max(40).optional(),
});
/** A private chat's turns: no repository, no bot (`bot/private-chat.ts`). */
export const privateChatInput = z.object({
  turns: z
    .array(z.object({ role: z.enum(["user", "assistant"]), text: text(20_000) }))
    .min(1)
    .max(60),
  /** What the person named their bot (`my-bot.ts`): cleaned again before the model reads it. */
  botName: z.string().max(60).optional(),
  /** Pictures attached to the newest message: checked again by the handler (`agent/images.ts`). */
  images: z.array(z.custom<Record<string, unknown>>(isRecord)).max(3).optional(),
  /** Text files attached to the newest message: checked again by the handler (`bot/attachments.ts`). */
  files: z
    .array(z.object({ name: z.string().max(200), text: z.string().max(20_000) }))
    .max(3)
    .optional(),
  /** Summoned in the editor: what it shows, checked again by the handler (`bot/editor-context.ts`). */
  editor: z.custom<Record<string, unknown>>(isRecord).optional(),
  /** Another saved model than the chosen one, for this answer: the person pressed for it. */
  provider: providerInput.optional(),
  /** `enterprise_spec_only` asks for Enterprise spec-only mode (`privacy-mode.ts`). */
  privacyMode: z.string().max(40).optional(),
});
/** One of the person's conversations with their bot (`my-bot.ts`). */
const chatId = z.string().regex(CHAT_ID);
export const chatInput = z.object({ chat: chatId });
/** A new title for one of them, cleaned by the handler. */
export const chatRenameInput = z.object({ chat: chatId, title: z.string().max(200) });
/** One of them pinned to the top of their list, or unpinned. */
export const chatPinInput = z.object({ chat: chatId, pinned: z.boolean() });
/** Words to find in the person's chats with their bot. */
export const chatSearchInput = z.object({ text: z.string().max(200) });
export const chatLoadInput = z.object({ chat: chatId.optional() });
/** The person's own bot: its name, cleaned by the handler, and its face. */
export const myBotInput = z.object({
  name: z.string().max(60),
  mascot: z.object({
    color: z.enum(Object.keys(MASCOT_COLORS) as [MascotColor, ...MascotColor[]]),
    body: z.enum(MASCOT_BODIES),
    face: z.enum(MASCOT_FACES),
  }),
});
/** A line a bot remembers (`bot/memory.ts`): its id, and the person's edit when they made one. */
const memoryId = z.string().regex(/^[0-9a-f]{16}$/);
export const memoryIdInput = z.object({ id: memoryId });
export const memoryKeepInput = z.object({ id: memoryId, text: text(1000).optional() });
/** Whose memory: a team bot's, or Aperture Bot's own (the private chat) without one. */
export const memoryScopeInput = z.object({ botId: botId.optional() });
/** The handler keeps only well-formed entries (`savedEntries`), the newest that fit. */
export const privateChatSaveInput = z.object({
  /** Left out: the first conversation, the private chat as it always was. */
  chat: chatId.optional(),
  entries: z.array(z.custom<Record<string, unknown>>(isRecord)).max(40),
});
export const botProfileInput = z.object({
  id: botId.optional(),
  name: text(40).min(1),
  repo: z.string().regex(REPO_FULL_NAME),
  mascot: z.object({
    color: z.enum(Object.keys(MASCOT_COLORS) as [MascotColor, ...MascotColor[]]),
    body: z.enum(MASCOT_BODIES),
    face: z.enum(MASCOT_FACES),
  }),
  personality: text(800),
  /** Left out: the bot keeps the model it has. */
  model: z.enum(BOT_MODELS).optional(),
  /** Left out: the bot keeps its rule. */
  allow: z.enum(BOT_ALLOW).optional(),
});
export const botIdInput = z.object({ id: botId });
/** The bot to star as main, or "" for none. */
export const botMainInput = z.object({ id: z.union([botId, z.literal("")]) });
/** The handler keeps only well-formed entries (`savedEntries`), the newest that fit. */
export const botChatSaveInput = z.object({
  id: botId,
  entries: z.array(z.custom<Record<string, unknown>>(isRecord)).max(40),
});
const repoFull = z.string().regex(REPO_FULL_NAME);
/** `repos`: the team's repositories; without them, the most recently pushed. */
export const botActivityInput = z.object({ repos: z.array(repoFull).max(15).optional() });
/** One repository's agent scorecard (`bot/scorecard.ts`). */
export const agentScorecardInput = z.object({ repo: repoFull });
/** A public pull request to check, as its link or `owner/repo#12`; the handler parses it. */
export const publicPullInput = z.object({ pr: z.string().trim().min(3).max(300) });
/** The team's repositories, for the Automation view: each one's daily brief. */
export const botTeamInput = z.object({ repos: z.array(repoFull).min(1).max(15) });
export const botTeamBriefInput = z.object({
  repos: z.array(repoFull).min(1).max(15),
  on: z.boolean(),
});
export const botJobsInput = z.object({
  owner: repoName,
  repo: repoName,
  label: z.boolean(),
  scheduled: text(2_000).optional(),
  weekly: z.boolean().optional(),
  pulls: z.boolean().optional(),
  review: z.boolean().optional(),
  issues: z.boolean().optional(),
  red: z.boolean().optional(),
  autoRed: z.boolean().optional(),
  autoBrief: z.boolean().optional(),
  follow: z.boolean().optional(),
  slack: z.boolean().optional(),
});
export const botAppInput = z.object({ owner: repoName, repo: repoName, on: z.boolean() });
export const botSetupInput = z.object({
  owner: repoName,
  repo: repoName,
  provider: z.enum(["grok", "openai", "anthropic", "gemini", "deepseek"]),
});
export const hostedCheckOnInput = z.object({ repo: text(201), block: z.boolean() });
export const hostedCheckId = z.object({ id: text(36) });
export const hostedCheckNowInput = z.object({
  id: text(36),
  number: z.number().int().min(1).max(2_000_000_000),
});
export const githubMergeInput = z.object({
  token: githubToken,
  owner: repoName,
  repo: repoName,
  base: text(255),
  head: text(255),
  pull: z.number().finite().optional(),
  /** The commit the project is at. A tab opened before this was asked for does not send it. */
  sha: text(64).optional(),
  message: text(2000),
});

export const mcpAddInput = z.object({
  name: text(100),
  url: text(500),
  token: text(1000).optional(),
});
export const mcpRemoveInput = z.object({ id: idInput });
export const mcpConfirmInput = z.object({
  server: text(100),
  tool: text(200),
  args: text(MAX_ARGS),
  // A tab opened before this was asked for does not send it.
  projectId: jobListInput.shape.projectId.optional(),
});

export const agentTokenCreateInput = z.object({ name: text(100) });
export const agentTokenRevokeInput = z.object({ id: idInput });
export const autonomyModeInput = z.object({
  mode: z.enum(["manual", "supervised", "autonomous"]),
});

export const projectIdInput = z.object({
  projectId: z.string().regex(/^prj_[a-zA-Z0-9_-]{1,64}$/),
});
export const projectCreateInput = z.object({
  name: z.string().trim().min(1).max(80),
});
export const projectRenameInput = projectIdInput.extend({
  name: z.string().trim().min(1).max(80),
});
export const projectWorkspaceSaveInput = projectIdInput.extend({
  files: z.record(z.string(), z.string()),
  baseRevision: z.number().int().positive(),
});
export const projectAutonomyInput = projectIdInput.extend({
  mode: z.enum(["manual", "supervised", "autonomous"]),
});
export const projectExecutionPolicyInput = projectIdInput.extend({
  allowScripts: z.boolean(),
  allowExternalNetwork: z.boolean(),
  allowMcp: z.boolean(),
  allowBackgroundJobs: z.boolean(),
});

/** Null takes the second model away. */
export const projectSecondModelInput = projectIdInput.extend({
  source: z.enum(SECOND_SOURCES).nullable(),
});

/** Confirms settings restored from a backup. A null project is the account default. */
export const heldSettingsConfirmInput = z.object({
  projectId: projectIdInput.shape.projectId.nullable(),
  version: text(64),
});

export const acpAddInput = z.object({
  name: text(100),
  kind: z.enum(["claude-code", "codex", "opencode", "grok-build", "custom"]),
  endpoint: text(500),
  // Signed tokens run to a couple of thousand characters. Kept whole or refused: a cut one never works.
  token: text(4000),
});

/** An answer to an outside agent: the sealed ticket from the card, and the option picked on it. */
export const acpAnswerInput = z.object({
  ticket: text(MAX_TICKET),
  optionId: text(MAX_OPTION),
});

export const workspaceSaveInput = z.object({
  name: text(200),
  files: z.record(z.string(), z.string()),
  baseRevision: z.number().finite().nullable(),
});

/**
 * A Composer request. Unknown keys pass through untouched, so a field added
 * to `AgentInput` keeps working before a schema line is written for it.
 */
export const agentInput = z
  .looseObject({
    mode: z.enum(["chat", "composer", "inline"]),
    instruction: z.string(),
    history: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })),
    files: z.array(z.object({ path: z.string(), content: z.string() })),
    projectId: z
      .string()
      .regex(/^prj_[a-zA-Z0-9_-]{1,64}$/)
      .optional(),
    /** The saved copy's revision when `files` holds only what changed since it. */
    base: z.number().int().nonnegative().optional(),
    removed: strings(500).optional(),
    activePath: z.string().nullish(),
    selection: object<NonNullable<AgentInput["selection"]>>().nullish(),
    openTabs: strings(500).optional(),
    recentPaths: strings(500).optional(),
    focusPaths: strings(500).optional(),
    source: modelSourceInput.nullish(),
    agentId: text(200).nullish(),
    phase: z.enum(["plan", "build", "skip"]).optional(),
    approvedPlan: objects<PlanEntry>().optional(),
    workers: objects<WorkerSpec>().optional(),
    role: z.enum(["build", "review"]).optional(),
    pendingEdits: objects<ProposedEdit>().optional(),
    debug: z.boolean().optional(),
    compacted: z.number().finite().optional(),
    standing: strings(200).optional(),
    refusals: strings(500).optional(),
    kept: strings(500).optional(),
    spot: object<Spot>().optional(),
    userMove: z.string().optional(),
    runtime: z.string().max(4000).optional(),
    browserRuns: object<BrowserRuns>().optional(),
    approvedScripts: z
      .array(
        z.object({
          script: z.string().max(80),
          hosts: z.array(z.string().max(253)).max(8),
          projectId: z
            .string()
            .regex(/^prj_[a-zA-Z0-9_-]{1,64}$/)
            .nullable(),
          approvalId: z.string().min(1).max(64).optional(),
        }),
      )
      .max(8)
      .optional(),
    unattended: z.boolean().optional(),
    images: z
      .array(
        z.object({ name: z.string().max(200), mediaType: z.string().max(40), data: z.string() }),
      )
      .max(10)
      .optional(),
  })
  .transform((input) => input as AgentInput);

/** One of the site's anonymous counts (event-counts.ts), by name: anything else is turned away. */
export const countEventInput = z.object({
  event: z.enum(Object.keys(EVENTS) as [CountEvent, ...CountEvent[]]),
});

/** /changelog: the newest releases, or all of them. */
export const changelogInput = z.object({ all: z.boolean().optional() });

export const projectBudgetInput = projectIdInput.extend({
  daily_tokens: z.number().int().min(1).max(2000000000).nullable(),
  daily_cents: z.number().int().min(1).max(100000000).nullable(),
  seconds: z.number().int().min(21).max(240).nullable(),
  parallel_jobs: z.number().int().min(1).max(1000).nullable(),
});

export const scheduleCreateInput = projectIdInput.extend({
  instruction: z.string().trim().min(1).max(8000),
  everyMinutes: z.number().int().min(15).max(525600),
  firstRun: z.string().datetime(),
});
export const scheduleActionInput = projectIdInput.extend({
  id: z.string().uuid(),
  action: z.enum(["pause", "resume", "delete"]),
});

export const jobNoticeReadInput = jobListInput.extend({
  ids: z
    .array(
      z
        .string()
        .regex(/^[1-9][0-9]{0,18}$/)
        .refine((value) => value.length < 19 || value <= "9223372036854775807"),
    )
    .min(1)
    .max(30),
});

/** A pull request link pasted in chat, looked up for its card. */
export const pullCardInput = z.object({
  url: z.string().trim().min(1).max(300),
});
