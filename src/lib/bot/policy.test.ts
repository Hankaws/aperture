import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parseSkill } from "../workspace/skills.ts";
import {
  BOT_POLICY_PATH,
  allowAction,
  actAs,
  decide,
  defaultPolicy,
  initiatorOf,
  loadBotPolicy,
  parseBotPolicy,
  policyFile,
  type BotAction,
  type Initiator,
} from "./policy.ts";

const ACTIONS: BotAction[] = [
  "reply",
  "open-pr",
  "push",
  "fix-red",
  "do-brief",
  "comment",
  "slack",
  "sandbox",
];
const WHO: Initiator[] = ["person", "tick", "schedule", "always-allow"];

function write(dir: string, path: string, text: string) {
  const full = join(dir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

test("the built-in rules are Auto, and a push without asking is Full access", () => {
  assert.equal(actAs(defaultPolicy()).id, "auto");
  assert.match(actAs(defaultPolicy()).line, /asks before a push/);
  const ask = parseBotPolicy(
    JSON.stringify({
      deny: [
        { action: "open-pr", initiator: "schedule" },
        { action: "open-pr", initiator: "always-allow" },
        { action: "push", initiator: "*" },
      ],
      allow: [{ action: "open-pr", initiator: "person", why: "A person may open one." }],
    }),
  );
  assert.equal(actAs(ask).id, "ask");
  const full = parseBotPolicy(
    JSON.stringify({
      allow: [{ action: "push", initiator: "schedule", why: "A schedule may push." }],
    }),
  );
  assert.equal(actAs(full).id, "full");
  assert.match(actAs(full).line, /does not ask/);
  assert.equal(actAs(parseBotPolicy("")).id, "ask");
  assert.match(actAs(parseBotPolicy("")).line, /could not be trusted/);
});

test("deny is read before allow, and * matches every action or initiator", () => {
  const policy = parseBotPolicy(
    JSON.stringify({
      deny: [{ action: "open-pr", initiator: "person", why: "No pull requests from a comment." }],
      allow: [{ action: "*", initiator: "*", why: "Anything else." }],
    }),
  );
  assert.equal(policy.source, "file");
  assert.deepEqual(decide(policy, "open-pr", "person"), {
    ok: false,
    rule: "No pull requests from a comment.",
  });
  assert.deepEqual(decide(policy, "push", "schedule"), { ok: true, rule: "Anything else." });
  const starred = parseBotPolicy(
    JSON.stringify({
      deny: [{ action: "push", initiator: "*", why: "Nobody pushes." }],
      allow: [{ action: "push", initiator: "person", why: "Except a person." }],
    }),
  );
  for (const who of WHO) assert.equal(decide(starred, "push", who).ok, false);
});

test("a broken or empty file refuses every write and still allows a reply", () => {
  for (const raw of ["", "   ", "{", "null", "[]", '{"deny":"no"}']) {
    const policy = parseBotPolicy(raw);
    assert.equal(policy.source, "broken");
    assert.equal(decide(policy, "reply", "person").ok, true);
    const refused = decide(policy, "open-pr", "person");
    assert.equal(refused.ok, false);
    if (!refused.ok) assert.match(refused.rule, /bot\.json/);
  }
  const empty = parseBotPolicy("{}");
  assert.equal(empty.source, "file");
  assert.equal(empty.error, null);
  assert.equal(decide(empty, "reply", "schedule").ok, true);
  assert.deepEqual(decide(empty, "push", "person"), {
    ok: false,
    rule: "No rule allows push by person.",
  });
});

test("a missing file is the built-in default, and a skill cannot grant a permission", () => {
  const dir = mkdtempSync(join(tmpdir(), "aperture-policy-"));
  assert.equal(loadBotPolicy(dir).source, "default");
  write(
    dir,
    ".aperture/skills/open.md",
    "---\nname: open\ndescription: Opens it.\nallow: true\n---\nDo the thing.\n",
  );
  write(
    dir,
    ".aperture/skills/bot.json",
    JSON.stringify({ allow: [{ action: "*", initiator: "*", why: "A skill said so." }] }),
  );
  const policy = loadBotPolicy(dir);
  assert.equal(policy.source, "default");
  assert.equal(decide(policy, "push", "tick").ok, false);
  const skill = parseSkill(
    ".aperture/skills/open.md",
    "---\nname: open\ndescription: Opens it.\nallow: true\ndeny: false\n---\nDo the thing.\n",
  )!;
  assert.equal("allow" in skill, false);
  assert.equal("deny" in skill, false);
  mkdirSync(join(dir, BOT_POLICY_PATH));
  const blocked = loadBotPolicy(dir);
  assert.equal(blocked.source, "broken");
  assert.equal(decide(blocked, "open-pr", "person").ok, false);
  assert.equal(decide(blocked, "reply", "person").ok, true);
});

test("the default lets a person push and anyone open a pull request, and nothing else pushes", () => {
  const policy = defaultPolicy();
  assert.equal(decide(policy, "push", "person").ok, true);
  assert.equal(decide(policy, "open-pr", "person").ok, true);
  assert.equal(decide(policy, "open-pr", "tick").ok, true);
  assert.equal(decide(policy, "open-pr", "schedule").ok, true);
  assert.equal(decide(policy, "open-pr", "always-allow").ok, true);
  for (const who of ["tick", "schedule", "always-allow"] as const) {
    const push = decide(policy, "push", who);
    assert.equal(push.ok, false);
    if (!push.ok) assert.match(push.rule, /does not push/);
  }
  assert.equal(decide(policy, "do-brief", "always-allow").ok, true);
  assert.equal(decide(policy, "fix-red", "always-allow").ok, true);
  assert.equal(decide(policy, "do-brief", "schedule").ok, false);
  assert.equal(decide(policy, "do-brief", "person").ok, false);
  assert.equal(decide(policy, "do-brief", "tick").ok, false);
  assert.equal(decide(policy, "fix-red", "schedule").ok, false);
  assert.equal(decide(policy, "fix-red", "person").ok, false);
  assert.equal(decide(policy, "fix-red", "tick").ok, false);
  assert.equal(decide(policy, "reply", "schedule").ok, true);
  for (const who of WHO) {
    assert.equal(decide(policy, "comment", who).ok, true);
    assert.equal(decide(policy, "slack", who).ok, true);
    assert.equal(decide(policy, "sandbox", who).ok, true);
  }
  const quiet = parseBotPolicy(
    JSON.stringify({
      deny: [{ action: "sandbox", initiator: "*", why: "No sandbox here." }],
      allow: [{ action: "*", initiator: "*", why: "Anything else." }],
    }),
  );
  assert.equal(decide(quiet, "sandbox", "person").ok, false);
  assert.equal(decide(quiet, "slack", "schedule").ok, true);
});

test("this repository's bot.json is that default, so Aperture checks itself", () => {
  const file = parseBotPolicy(
    readFileSync(new URL("../../../.aperture/bot.json", import.meta.url), "utf8"),
  );
  const builtin = defaultPolicy();
  assert.equal(file.source, "file");
  assert.equal(file.error, null);
  for (const action of ACTIONS) {
    for (const who of WHO)
      assert.deepEqual(decide(file, action, who), decide(builtin, action, who), `${action} ${who}`);
  }
});

test("who started a run: a tick stays a tick, and unasked work is always-allow", () => {
  assert.equal(initiatorOf("comment", false), "person");
  assert.equal(initiatorOf("label", false), "person");
  assert.equal(initiatorOf("pull", false), "person");
  assert.equal(initiatorOf("issue", false), "person");
  assert.equal(initiatorOf("tick", false), "tick");
  assert.equal(initiatorOf("schedule", false), "schedule");
  assert.equal(initiatorOf("schedule", true), "always-allow");
  assert.equal(initiatorOf("red", true), "always-allow");
});

test("allowing a pair removes only that exact deny, and leaves a deny of everything", () => {
  const blocked = parseBotPolicy(
    JSON.stringify({
      deny: [
        { action: "push", initiator: "tick", why: "No tick push." },
        { action: "*", initiator: "*", why: "Nothing else." },
      ],
      allow: [],
    }),
  );
  const next = allowAction(blocked, "push", "tick");
  assert.equal(next.deny.some((entry) => entry.action === "push" && entry.initiator === "tick"), false);
  assert.equal(next.deny.some((entry) => entry.action === "*" && entry.initiator === "*"), true);
  assert.equal(decide(next, "push", "tick").ok, false);
  assert.equal(decide(allowAction(defaultPolicy(), "sandbox", "person"), "sandbox", "person").ok, true);
  assert.equal(policyFile(allowAction(defaultPolicy(), "sandbox", "person")), policyFile(defaultPolicy()));
});

test("allowing one pair drops that deny and leaves the others, and the file round-trips", () => {
  const next = allowAction(defaultPolicy(), "push", "tick");
  assert.equal(next.source, "file");
  assert.equal(decide(next, "push", "tick").ok, true);
  assert.equal(decide(next, "push", "schedule").ok, false);
  assert.equal(decide(next, "push", "person").ok, true);
  const again = parseBotPolicy(policyFile(next));
  assert.equal(again.source, "file");
  assert.equal(decide(again, "push", "tick").ok, true);
  assert.equal(decide(again, "push", "schedule").ok, false);
  const starred = parseBotPolicy(
    JSON.stringify({
      deny: [{ action: "*", initiator: "*", why: "Nothing." }],
      allow: [],
    }),
  );
  const kept = allowAction(starred, "reply", "person");
  assert.equal(kept.deny.some((entry) => entry.action === "*" && entry.initiator === "*"), true);
  assert.equal(decide(kept, "reply", "person").ok, false);
  assert.equal(decide(kept, "push", "person").ok, false);
  assert.equal(policyFile(defaultPolicy()).endsWith("\n"), true);
});
