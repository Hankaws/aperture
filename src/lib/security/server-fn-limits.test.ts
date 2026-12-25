import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

/**
 * The pages are not the only callers of a server function, and a page can loop. These tests read
 * the source, so that a new one either has a limit and asks who is calling, or is named here with
 * the reason why not.
 */
const src = new URL("../../", import.meta.url);

type ServerFn = { name: string; method: string; file: string; body: string };

const serverFns: ServerFn[] = readdirSync(src, { recursive: true, encoding: "utf8" })
  .map((file) => file.replaceAll("\\", "/"))
  .filter((file) => /\.tsx?$/.test(file) && !file.includes(".test."))
  .flatMap((file) => {
    const text = readFileSync(new URL(file, src), "utf8");
    const starts = [...text.matchAll(/^(?:export )?const (\w+) = createServerFn\((.*)\)/gm)];
    // Not the examples in comments.
    const calls = text.match(/^[^*\n]*= createServerFn\(/gm) ?? [];
    assert.equal(starts.length, calls.length, `every server function in ${file} is read`);
    return starts.map((start, i) => ({
      name: start[1]!,
      method: /method: "(\w+)"/.exec(start[2]!)?.[1] ?? "GET",
      file,
      body: text.slice(start.index, starts[i + 1]?.index ?? text.length),
    }));
  });

const named = (names: string) => names.trim().split(/\s+/);

/** Held by `overAllCalls` alone, as every call of a signed-in person is. */
const NO_LIMIT_OF_ITS_OWN = [
  // They answer from this account's rows.
  ...named(`getAccount myFounding getProjectAutonomyMode getProjectBudget getProjectExecutionPolicy
    getProjectMemory getProjectSecondModel githubStatus listAgentNotifications listAgents
    listAgentTokens listBots listJobEvents listJobs listProjectExecutionPolicyEvents
    listProjectTeams listSchedules mcpStatus readFounderDashboard`),
  // They remove, and must work whenever a person asks.
  ...named(`cancelJob clearGithubAccount clearProjectAutonomyOverride deleteAccount deleteAgent
    deleteBot deleteProject deleteProjectTeam pauseJob removeMcpServer revokeAgentToken`),
  // They write over one small row that is there already, or one for each task that is.
  ...named(`changeSchedule confirmRestoredSettings markJobNotificationsRead renameProject
    resetSession saveProjectBudget setAutonomyMode setModelSource setPlan setPreferredProvider
    setProjectAutonomyMode setProjectSecondModel setSessionCap`),
  // It says which model this site answers with, and is no account's.
  "getAiStatus",
  // Grok's own, kept as it came.
  "getConnectorReadiness",
];

/** The limit is counted by a helper they start with. */
const IN_A_HELPER: Record<string, [file: string, helper: string]> = {
  previewPlanChange: ["lib/billing/api.ts", "changeTarget"],
  changePlan: ["lib/billing/api.ts", "changeTarget"],
  privateChat: ["lib/bot/private-chat.server.ts", "runPrivateChat"],
  botChat: ["lib/github/bot.ts", "chatTurn"],
};

/** Open to everybody, and the same for everybody. */
const NOBODY_ASKED = named(`billingOpen countEvent ensureVisitor getAiStatus getConnectorReadiness
  getDirectGoogleMode githubConnectAvailable isTestSite paddleClient publicFounding readChangelog`);

const COUNTS = /\b(?:overLimit|withinLimit)\(/;

test("every server function that changes or fetches something has a limit, or is named with the reason", () => {
  const without = serverFns
    .filter((fn) => fn.method === "POST" && !COUNTS.test(fn.body) && !(fn.name in IN_A_HELPER))
    .map((fn) => fn.name);
  assert.deepEqual(without.sort(), [...NO_LIMIT_OF_ITS_OWN].sort());
});

test("a signed-in person's calls are counted together, before any of them is answered", () => {
  const text = readFileSync(new URL("lib/auth/middleware.ts", src), "utf8");
  const start = text.indexOf("export const authMiddleware");
  const body = text.slice(start, text.indexOf("export const agentCallerMiddleware"));
  assert.match(body, /overAllCalls\(userId\)[\s\S]+throw new Error\(busy\)[\s\S]+return next\(/);
});

test("the helpers count before they do anything", () => {
  for (const [name, [file, helper]] of Object.entries(IN_A_HELPER)) {
    assert.ok(serverFns.find((fn) => fn.name === name)?.body.includes(`${helper}(`), name);
    const text = readFileSync(new URL(file, src), "utf8");
    const start = text.search(new RegExp(`^(?:export )?async function ${helper}\\(`, "m"));
    assert.ok(start >= 0, `${helper} in ${file}`);
    assert.match(text.slice(start, start + 1_500), COUNTS, `${helper} in ${file}`);
  }
});

test("every server function asks who is calling, or answers everybody the same", () => {
  const open = serverFns
    .filter(({ body }) => !/\b(?:auth|agentCaller|publicCaller)Middleware\b/.test(body))
    .map((fn) => fn.name);
  assert.deepEqual(open.sort(), [...NOBODY_ASKED].sort());
});
