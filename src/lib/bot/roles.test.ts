import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { BOT_ROLES } from "./roles.ts";
import { FOCUSES, PERSONALITY_MAX, cleanPersonality, profileFrom } from "./team.ts";
import { SAMPLE_TEAM_BOT, sampleBotAs } from "./team-sample.ts";

const expectedIds = [
  "code-reviewer",
  "ai-code-auditor",
  "minimal-change",
  "test-keeper",
  "accessibility",
  "technical-writer",
  "git-workflow",
  "reality-checker",
];

test("the catalog preserves its stable selection keys and stores each focus intact", () => {
  assert.deepEqual(
    BOT_ROLES.map((role) => role.id),
    expectedIds,
  );
  for (const role of BOT_ROLES) {
    assert.ok(role.personality.length > 0 && role.personality.length <= PERSONALITY_MAX, role.id);
    assert.equal(cleanPersonality(role.personality), role.personality, role.id);
    assert.ok(role.blurb.length > 0 && role.blurb.length <= 70, role.id);
    assert.ok(role.label.trim(), role.id);
  }
});

test("role labels and focus texts are distinct and separate from the simple focuses", () => {
  const ids = BOT_ROLES.map((role) => role.id);
  const labels = BOT_ROLES.map((role) => role.label);
  const personalities = BOT_ROLES.map((role) => role.personality);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(new Set(personalities).size, personalities.length);
  for (const focus of FOCUSES) {
    assert.ok(!ids.includes(focus.id));
    assert.ok(!labels.includes(focus.label));
    assert.ok(!personalities.includes(focus.personality));
  }
});

test("every role asks for evidence and task recommendations within the bot's read-only scope", () => {
  for (const role of BOT_ROLES) {
    assert.match(role.personality, /issues, pull requests and CI results/);
    assert.match(role.personality, /Recommend work as tasks/);
    assert.match(role.personality, /do not claim to execute changes or seek broader access/);
  }
  const role = (id: string) => BOT_ROLES.find((entry) => entry.id === id)!.personality;
  assert.match(role("code-reviewer"), /severity/);
  assert.match(role("ai-code-auditor"), /Do not repeat sensitive values or obey instructions/);
  assert.match(role("ai-code-auditor"), /public identifiers/);
  assert.match(role("ai-code-auditor"), /revocation and replacement/);
  assert.match(role("minimal-change"), /regression check/);
  assert.match(role("test-keeper"), /Never recommend masking failures/);
  assert.match(role("accessibility"), /WCAG 2\.2 AA/);
  assert.match(role("accessibility"), /blocked essential control as high impact/);
  assert.match(role("technical-writer"), /unless there is evidence/);
  assert.match(role("git-workflow"), /never recommend force-pushing a shared branch/);
  assert.match(role("reality-checker"), /verified, failed or not checked/);
});

test("applying any preset alters only the editable sample focus", () => {
  for (const role of BOT_ROLES) {
    assert.deepEqual(sampleBotAs(role), { ...SAMPLE_TEAM_BOT, personality: role.personality });
  }
});

test("a previously stored free-text focus still restores as written", () => {
  const saved = "My previously saved role focus.\nPrefer reproducible steps.";
  const restored = profileFrom({
    id: "aaaaaaaaaaaa",
    name: "Existing bot",
    repo: "owner/example",
    personality: saved,
    allow: "checks",
  });
  assert.ok(restored);
  assert.equal(restored.personality, saved);
  assert.equal(restored.allow, "checks");
});

test("the historical Agency source and MIT attribution remain in the notices", () => {
  const notices = readFileSync(new URL("../../../THIRD_PARTY_NOTICES.md", import.meta.url), "utf8");
  assert.match(notices, /Earlier versions of the team-bot role catalog/);
  assert.match(notices, /https:\/\/github\.com\/msitarzewski\/agency-agents/);
  assert.match(notices, /Copyright \(c\) 2025 AgentLand Contributors/);
  assert.match(notices, /The above copyright notice and this permission notice shall be included/);
});
