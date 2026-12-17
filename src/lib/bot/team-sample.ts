import type { BotProfile } from "./team";
import type { BotChatEvent, BotSetup } from "@/lib/github/bot";
import type { BotRole } from "./roles";

/**
 * A team bot to try before connecting GitHub: Iris, on the editor demo's project (harbor-api),
 * answering the chat's suggestions from recorded answers, with one more for each role. Nothing
 * reaches the server.
 */
export const SAMPLE_TEAM_BOT: BotProfile = {
  id: "sampleiris000001",
  name: "Iris",
  repo: "example/harbor-api",
  mascot: { color: "teal", body: "lens", face: "happy" },
  personality: "Keeps main green and reviews pull requests.",
  model: "",
  allow: "ask",
  lastLine: "",
  main: true,
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

export const SAMPLE_TEAM_SETUP: BotSetup = {
  fullName: "example/harbor-api",
  defaultBranch: "main",
  canWrite: true,
  isAdmin: false,
  workflow: null,
  ownerType: "User",
  appVariable: null,
  appSecret: null,
  secret: null,
  pullsAllowed: null,
  open: [],
};

/** What it looks at, as the real chat says it: while it looks (`doing`), then under the answer (`done`). */
type Look = { doing: string; done: string };
type Recorded = { asks: string; looks: Look[]; text: string };

const CI: Look = { doing: "Checking CI", done: "CI" };
const ISSUE_12: Look = { doing: "Reading #12", done: "#12" };
const ISSUE_14: Look = { doing: "Reading #14", done: "#14" };
const PULL_11: Look = { doing: "Reading #11", done: "#11" };

const RECORDED: Recorded[] = [
  {
    asks: "What's broken right now?",
    looks: [CI, ISSUE_12],
    text: "Main is red. The test **starts page 0 at the first task** fails: page 0 starts at the second task.\n\nThe cause is in `listTasks`: it slices from `start + 1`, so every page skips one task. That is issue #12, *Fix pagination*.\n\nShall I fix it? I would open a pull request with the one-line change, with the checks run on it.",
  },
  {
    asks: "Summarise the open issues",
    looks: [{ doing: "Looking at open issues and pull requests", done: "open issues" }],
    text: "Three are open:\n\n- **#12 Fix pagination**: page 1 skips the first task. A bug, and why main is red.\n- **#14 Validate createTask input**: a title longer than 80 characters is accepted. Small, with a clear fix.\n- **#15 Add a due date to tasks**: a feature, which needs a decision on the format first.\n\nI would take #12 first: it is what keeps main red.",
  },
  {
    asks: "How did your recent tasks go?",
    looks: [{ doing: "Reading its recent tasks", done: "bot tasks" }],
    text: "Two this week:\n\n- **Index the workspace** (#9): done, merged on Tuesday once the checks passed.\n- **Add request logging** (#11): the pull request is open and waits for your review.\n\nNothing failed.",
  },
  {
    asks: "Fix the newest bug report",
    looks: [ISSUE_12],
    text: "The newest bug report is #12, *Fix pagination*. The fix is one line in `listTasks`:\n\n```ts\nreturn tasks.slice(start, start + pageSize);\n```\n\nOn your own repository I would open a pull request with this change, run the checks on it, and wait for you. I am a sample, so nothing is sent: connect GitHub to make a bot of your own.",
  },
];

/**
 * One more question for each role (`roles.ts`, by id), answered the way that role's focus asks
 * for: picking a role on the sample adds it as the first suggestion.
 */
export const SAMPLE_ROLE_ASKS: Readonly<Record<string, Recorded>> = {
  "code-reviewer": {
    asks: "Review the open pull request",
    looks: [PULL_11],
    text: "**#11 Add request logging**: two blockers, one suggestion, one nit.\n\n**Blockers.**\n\n- `src/index.ts` writes the log line after the handler returns, so a request that throws is never logged, and those are the ones you need. Log in a `finally`.\n- It logs every header, `Authorization` included. Log the method, path and status only.\n\n**Suggestion.** Nothing in `tests/` covers the logger: one test that a 404 is logged would.\n\n**Nit.** `logReq` reads better as `logRequest`.\n\nDone well: one line per request, in the same place for every route.",
  },
  "ai-code-auditor": {
    asks: "Did the last change leak anything?",
    looks: [PULL_11],
    text: "One thing to act on, in **#11**: `src/index.ts` logs every request header, and that includes `Authorization`. Anyone who can read the logs can then call the API as that person. Log the method, path and status only.\n\nThere are no keys in the code, and nothing reaches a browser: harbor-api is a server, so there is no bundle for a secret to end up in.\n\nIf #11 ran anywhere with real tokens, rotate them: deleting the log line does not un-leak what was written.",
  },
  "minimal-change": {
    asks: "Fix #14 with the smallest change",
    looks: [ISSUE_14],
    text: 'Three lines in `requireTitle` (`src/lib/validate.ts`), where a comment already marks the gap:\n\n```ts\nif (value.trim().length > 80) {\n  throw new HttpError(400, "invalid_title", "title is at most 80 characters");\n}\n```\n\nThat makes **rejects a title longer than 80 characters** pass, and nothing else changes. I left `patchTask` alone, though it takes a title of any length too: #14 does not ask for that, so it should be an issue of its own.',
  },
  "test-keeper": {
    asks: "What has no test yet?",
    looks: [{ doing: "Reading the tests", done: "tests" }],
    text: "Three tests are red, and each is right to be: **starts page 0 at the first task** (#12), **returns 404 for an unknown id**, and **rejects a title longer than 80 characters** (#14). Fix the code, not the tests.\n\nWhat no test covers yet:\n\n- **PATCH /tasks/:id**: nothing checks a patch, or that a long title is refused there too.\n- **A page past the end**: `listTasks(99, 10)` should return an empty list.\n- **GET /health**: one request, one assertion.\n\nI would propose one task for each.",
  },
  accessibility: {
    asks: "Are the API's errors accessible?",
    looks: [{ doing: "Reading the error responses", done: "errors" }],
    text: "harbor-api has no screens of its own, so nothing here can be held to WCAG 2.2 AA directly. What it does decide is what an app built on it can say:\n\n- **3.3.1 Error Identification**: a refused title comes back as `invalid_title` with *title is required*. That names the field and the problem, so an app can show it by the box.\n- **3.3.3 Error Suggestion**: when #14 adds the 80-character limit, say the limit in the message, so the person knows what to change.\n\nWhether an app shows these well takes a person with a keyboard and a screen reader on that app: no tool here can tell.",
  },
  "technical-writer": {
    asks: "Does the README still match the code?",
    looks: [{ doing: "Reading the README", done: "README" }],
    text: "Mostly. Three changes:\n\n- **Layout** lists six files but not `src/routes/health.ts` or `src/types.ts`. Add both.\n- **Known issues** has no issue numbers. Link #12 and #14, so each line leads to its fix.\n- It says how to run the tests but not the API. Add `npm start`, and what it serves.\n\nWhen #12 and #14 are fixed, their lines should leave *Known issues* in the same pull request.",
  },
  "git-workflow": {
    asks: "Is the history easy to follow?",
    looks: [{ doing: "Reading recent commits", done: "commits" }],
    text: "Main reads well. **#11** is the one to tidy:\n\n- It mixes two changes: the request logging, and a rename in `src/router.ts`. Move the rename to its own pull request, so each can be reviewed and reverted alone.\n- Two of its commits say only *wip* and *fix*. Say what changed, such as *Log method, path and status for each request*.\n- Its branch is 14 commits behind main. Two people push to it, so merge main in rather than rebase: a rebase would make them both reset their copies.\n\nNone of this needs a force-push.",
  },
  "reality-checker": {
    asks: "Is #11 ready to merge?",
    looks: [PULL_11, CI],
    text: "**Needs work.** #11 says it logs every request. The evidence for that:\n\n- **Tests**: none for the logger.\n- **CI**: red, because main is red (#12), so it says nothing about #11 either way.\n- **Output**: no sample of the log in the description.\n\nAnd the diff does less than the title says: a request that throws is never logged. Fix #12 so CI means something, add a test that a request is logged, and paste a few real lines. Then ask me again.",
  },
};

const OTHERWISE: Recorded = {
  asks: "",
  looks: [],
  text: "I am a sample bot with recorded answers, so I can only answer the suggestions. Connect GitHub and make a bot of your own: it reads your repository and answers anything.",
};

/** The sample's suggestions: a role's own question first, when it has one. */
export function sampleSuggestions(role?: string | null): string[] {
  const own = role ? SAMPLE_ROLE_ASKS[role]?.asks : undefined;
  return [...(own ? [own] : []), ...RECORDED.map((r) => r.asks)];
}

/** Iris working as `role`: its focus in place of hers. */
export function sampleBotAs(role?: BotRole | null): BotProfile {
  return role ? { ...SAMPLE_TEAM_BOT, personality: role.personality } : SAMPLE_TEAM_BOT;
}

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

/**
 * The recorded answer to a question: one of the suggestions (with `role`'s own among them), asked
 * as it is, or a note that says so.
 */
export function sampleAnswer(
  question: string,
  role?: string | null,
): { looks: Look[]; text: string } {
  const asked = plain(question);
  const own = role ? SAMPLE_ROLE_ASKS[role] : undefined;
  const hit = [...(own ? [own] : []), ...RECORDED].find((r) => plain(r.asks) === asked);
  const { looks, text } = hit ?? OTHERWISE;
  return { looks, text };
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * The sample's answer as the server's stream would bring it: what it read, then the text a few
 * words at a time, then the reply. `delay` is the pause between steps (none in tests); `role`,
 * the role it works as.
 */
export async function* sampleTeamStream(
  question: string,
  delay = 35,
  role?: string | null,
): AsyncGenerator<BotChatEvent> {
  const { looks, text } = sampleAnswer(question, role);
  for (const look of looks) {
    await pause(delay * 8);
    yield { type: "look", line: look.doing };
  }
  const words = text.split(/(?<=\s)/);
  for (let i = 0; i < words.length; i += 3) {
    await pause(delay);
    yield { type: "text", text: words.slice(i, i + 3).join("") };
  }
  yield {
    type: "done",
    reply: {
      ok: true,
      reply: text,
      proposals: [],
      looked: looks.map((l) => l.done),
      memories: [],
    },
  };
}
