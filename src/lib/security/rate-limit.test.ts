import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ALL_CALLS,
  heldKeys,
  isOverLimit,
  LIMITS,
  overAllCalls,
  overLimit,
  rateLimit,
  setSharedCount,
  withinLimit,
} from "./rate-limit.ts";

// This copy's memory alone, unless a test hands in a shared count.
setSharedCount(null);

test("a user gets the limit's worth of calls a minute, then a message, then calls again a minute later", async () => {
  const t0 = 1_000_000;
  for (let i = 0; i < LIMITS.import; i++)
    assert.equal(await overLimit("import", "u1", t0 + i), null, `call ${i + 1}`);
  assert.equal(
    await overLimit("import", "u1", t0 + 10),
    "Too many repository imports in a minute. Wait a few seconds and try again.",
  );
  // Another user, and another kind of call for the same user, are counted apart.
  assert.equal(await overLimit("import", "u2", t0 + 10), null);
  assert.equal(await overLimit("publish", "u1", t0 + 10), null);
  // A minute after the first calls, the window has moved on.
  assert.equal(await overLimit("import", "u1", t0 + 60_001), null);
});

test("refused calls do not extend the wait", () => {
  const t0 = 5_000_000;
  for (let i = 0; i < 3; i++) assert.ok(rateLimit("k", 3, 1_000, t0));
  for (let i = 0; i < 10; i++) assert.equal(rateLimit("k", 3, 1_000, t0 + 100 + i), false);
  assert.ok(rateLimit("k", 3, 1_000, t0 + 1_001));
});

test("normal editor use stays well under every limit", () => {
  // Autosave fires at most every 2.5 s; the PR status poll every 30 s.
  assert.ok(LIMITS.save >= 2 * (60 / 2.5));
  assert.ok(LIMITS.checks >= 10 * (60 / 30));
});

test("keys idle for a whole minute are dropped once many are held", () => {
  const t0 = 9_000_000;
  for (let i = 0; i < 5_100; i++) rateLimit(`burst:${i}`, 1, 60_000, t0);
  assert.ok(heldKeys() > 5_000);
  rateLimit("later", 1, 60_000, t0 + 61_000);
  assert.ok(heldKeys() < 100, `held ${heldKeys()}`);
});

test("every server function that costs server time checks its limit first", async () => {
  const { readFileSync } = await import("node:fs");
  const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");
  const expected: Array<[file: string, fn: string, limit: string]> = [
    ["lib/agent/api.ts", "runAgent", "composer"],
    ["routes/api/agent.ts", "POST", "composer"],
    ["lib/github/api.ts", "importGithubRepo", "import"],
    ["lib/github/api.ts", "listGithubRepos", "repos"],
    ["lib/github/api.ts", "publishGithub", "publish"],
    ["lib/github/api.ts", "githubChecks", "checks"],
    ["lib/github/api.ts", "postGithubReview", "review"],
    ["lib/github/api.ts", "mergeGithub", "merge"],
    ["lib/workspace/sync.api.ts", "saveWorkspace", "save"],
    ["lib/mcp/api.ts", "confirmMcpCall", "mcp"],
    ["lib/mcp-server/tokens.api.ts", "createAgentToken", "tokens"],
    ["routes/api/mcp.ts", "POST", "agentChecks"],
    ["lib/billing/polar.api.ts", "startPolarCheckout", "billing"],
    ["lib/billing/polar.api.ts", "openPolarPortal", "billing"],
    ["lib/billing/polar.api.ts", "refreshPolarSubscription", "billing"],
    ["lib/billing/team.api.ts", "getBillingUsage", "usage"],
    ["lib/billing/team.api.ts", "getTeamOrg", "usage"],
    ["lib/billing/team.api.ts", "addTeamOrgMember", "team"],
    ["lib/billing/api.ts", "saveProviderKey", "settings"],
    ["lib/billing/api.ts", "saveCustomEndpoint", "settings"],
    ["lib/github/api.ts", "saveGithubToken", "settings"],
    ["lib/acp/api.ts", "saveAgent", "settings"],
    ["lib/mcp/api.ts", "saveMcpServer", "settings"],
    ["lib/jobs/api.ts", "startJob", "composer"],
    ["lib/jobs/api.ts", "retryJob", "composer"],
    ["lib/jobs/api.ts", "resumeJob", "composer"],
    ["lib/jobs/schedule-api.ts", "createSchedule", "save"],
    ["lib/projects/api.ts", "createProject", "save"],
    ["lib/projects/api.ts", "saveProjectWorkspace", "save"],
    ["lib/projects/api.ts", "loadProjectWorkspace", "open"],
    ["lib/projects/api.ts", "setProjectExecutionPolicy", "save"],
    ["lib/agent/memory-api.ts", "saveProjectMemory", "save"],
    ["lib/agent/team-api.ts", "saveProjectTeam", "save"],
    ["lib/github/pull-card.api.ts", "pullCardFacts", "pullCards"],
  ];
  for (const [file, fn, limit] of expected) {
    const text = read(file);
    const start = text.search(new RegExp(`(export const ${fn} = createServerFn|${fn}: async)`));
    assert.ok(start >= 0, `${fn} in ${file}`);
    // The handler's opening lines, before any work is done. The MCP route screens the
    // caller and reads its (capped) body first, so its limit sits a little further in.
    const head = text.slice(start, start + 1_500);
    assert.match(
      head,
      new RegExp(`await overLimit\\("${limit}"`),
      `${fn} in ${file} should await overLimit("${limit}", …)`,
    );
  }
});

test("everything one person asks for has a limit together, many editors above what one asks", () => {
  // One editor with a background job: its list every 2.2 s, the notices and a pull request's
  // checks every 30 s, and an autosave every 2.5 s while somebody types.
  assert.ok(ALL_CALLS >= 10 * (60 / 2.2 + 2 * (60 / 30) + 60 / 2.5));
  const t0 = 140_000_000;
  for (let i = 0; i < ALL_CALLS; i++) assert.equal(overAllCalls("u-all", t0 + i), null);
  const message = overAllCalls("u-all", t0 + ALL_CALLS);
  assert.equal(message, "Too many requests in a minute. Wait a few seconds and try again.");
  assert.ok(isOverLimit(message));
  assert.equal(overAllCalls("u-else", t0 + ALL_CALLS), null);
  assert.equal(overAllCalls("u-all", t0 + 60_001), null);
});

test("a steady pace under the limit is never refused, however long it goes on", () => {
  // The window slides: a limiter that only resets after a quiet minute would refuse this by call 31.
  const t0 = 50_000_000;
  for (let i = 0; i < 900; i++) {
    assert.ok(rateLimit("steady", 30, 60_000, t0 + i * 2_100), `call ${i + 1}`);
  }
});

test("isOverLimit knows overLimit's message and nothing else", async () => {
  const t0 = 90_000_000;
  for (let i = 0; i < LIMITS.bot; i++) await overLimit("bot", "u-over", t0 + i);
  const message = await overLimit("bot", "u-over", t0 + 100);
  assert.ok(message && isOverLimit(message));
  assert.equal(isOverLimit("Connect GitHub first, in Settings."), false);
  assert.equal(isOverLimit("Too many open pull requests on this repo."), false);
});

test("the count every server copy shares can refuse a call this copy would let through", async () => {
  const seen: string[] = [];
  setSharedCount(async (key) => (seen.push(key), false));
  try {
    assert.equal(await withinLimit("shared-refuses", 5), false);
    assert.match((await overLimit("save", "u-shared")) ?? "", /^Too many saves in a minute/);
    assert.deepEqual(seen, ["shared-refuses", "save:u-shared"]);
  } finally {
    setSharedCount(null);
  }
});

test("a shared count that fails lets the call through; this copy's own count still holds", async () => {
  setSharedCount(async () => {
    throw new Error("database unreachable");
  });
  const warn = console.warn;
  console.warn = () => {};
  try {
    const t0 = 120_000_000;
    for (let i = 0; i < 2; i++) assert.ok(await withinLimit("shared-down", 2, 60_000, t0 + i));
    assert.equal(await withinLimit("shared-down", 2, 60_000, t0 + 5), false);
  } finally {
    console.warn = warn;
    setSharedCount(null);
  }
});

test("a call this copy refuses never reaches the shared count", async () => {
  let asked = 0;
  setSharedCount(async () => (asked++, true));
  try {
    const t0 = 130_000_000;
    assert.ok(await withinLimit("local-first", 1, 60_000, t0));
    assert.equal(await withinLimit("local-first", 1, 60_000, t0 + 1), false);
    assert.equal(asked, 1);
  } finally {
    setSharedCount(null);
  }
});

test("a deleted/deleting account or unavailable runtime database never falls open", async () => {
  for (const code of ["PFD01", "PFD02", "PFR01"]) {
    setSharedCount(async () => {
      throw Object.assign(new Error("account fence"), { code });
    });
    try {
      assert.equal(await withinLimit("account-fence:" + code, 5), false);
    } finally {
      setSharedCount(null);
    }
  }
});
