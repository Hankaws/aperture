import assert from "node:assert/strict";
import { test } from "node:test";
import { BOT_ROLES, ROLES_SOURCE } from "./roles.ts";
import { FOCUSES, PERSONALITY_MAX, cleanPersonality } from "./team.ts";

test("each role is a focus the profile keeps as it is", () => {
  for (const role of BOT_ROLES) {
    assert.ok(role.personality.length <= PERSONALITY_MAX, `${role.id} is too long`);
    assert.equal(cleanPersonality(role.personality), role.personality, `${role.id} would change`);
    assert.ok(role.blurb.length <= 70, `${role.id}'s blurb is long for one line`);
    assert.ok(role.from.trim(), `${role.id} names the agent it is from`);
  }
});

test("roles have their own ids and labels, apart from the four focuses", () => {
  const ids = BOT_ROLES.map((r) => r.id);
  const labels = BOT_ROLES.map((r) => r.label);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(new Set(labels).size, labels.length);
  for (const f of FOCUSES) {
    assert.ok(!ids.includes(f.id));
    assert.ok(!labels.includes(f.label));
  }
});

test("the source is credited with its license", () => {
  assert.equal(ROLES_SOURCE.license, "MIT");
  assert.match(ROLES_SOURCE.url, /^https:\/\/github\.com\/msitarzewski\/agency-agents$/);
});
