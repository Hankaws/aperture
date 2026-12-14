import type { BotProfile } from "./team";
import type { BotChatEvent, BotSetup } from "@/lib/github/bot";

/**
 * A team bot to try before connecting GitHub: Iris, on the editor demo's project (harbor-api),
 * answering the chat's four suggestions from recorded answers. Nothing reaches the server.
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

const RECORDED: Recorded[] = [
  {
    asks: "What's broken right now?",
    looks: [CI, ISSUE_12],
    text: "Main is red. The test **listTasks returns the first page** fails: page 1 starts at the second task.\n\nThe cause is in `listTasks`: it slices from `start + 1`, so every page skips one task. That is issue #12, *Fix pagination*.\n\nShall I fix it? I would open a pull request with the one-line change, with the checks run on it.",
  },
  {
    asks: "Summarise the open issues",
    looks: [{ doing: "Looking at open issues and pull requests", done: "open issues" }],
    text: "Three are open:\n\n- **#12 Fix pagination**: page 1 skips the first task. A bug, and why main is red.\n- **#14 Validate createTask input**: an empty title is accepted. Small, with a clear fix.\n- **#15 Add a due date to tasks**: a feature, which needs a decision on the format first.\n\nI would take #12 first: it is what keeps main red.",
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

const OTHERWISE: Recorded = {
  asks: "",
  looks: [],
  text: "I am a sample bot with recorded answers, so I can only answer the four suggestions. Connect GitHub and make a bot of your own: it reads your repository and answers anything.",
};

const plain = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9 ]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

/** The recorded answer to a question: one of the four suggestions, asked as it is, or a note that says so. */
export function sampleAnswer(question: string): { looks: Look[]; text: string } {
  const asked = plain(question);
  const hit = RECORDED.find((r) => plain(r.asks) === asked);
  const { looks, text } = hit ?? OTHERWISE;
  return { looks, text };
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * The sample's answer as the server's stream would bring it: what it read, then the text a few
 * words at a time, then the reply. `delay` is the pause between steps (none in tests).
 */
export async function* sampleTeamStream(
  question: string,
  delay = 35,
): AsyncGenerator<BotChatEvent> {
  const { looks, text } = sampleAnswer(question);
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
