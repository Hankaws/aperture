import assert from "node:assert/strict";
import { test } from "node:test";
import { firstRunTips, firstRunVisible } from "./first-run.ts";

test("the guide has three tips in order, and says answers are recorded only on a replay host", () => {
  const replay = firstRunTips(true);
  assert.deepEqual(
    replay.map((tip) => tip.id),
    ["checks", "own-code", "model"],
  );
  assert.match(replay[2]!.title, /recorded/);
  assert.match(replay[2]!.body, /Free and with no key/);
  assert.match(replay[2]!.body, /Aperture Bot runs a real model/);
  const demo = firstRunTips(true, true);
  assert.equal(demo[2]!.title, replay[2]!.title);
  assert.match(demo[2]!.body, /With your own model key they are real/);
  const live = firstRunTips(false);
  assert.equal(live[2]!.title, "Pick a model");
  assert.doesNotMatch(live[2]!.body, /recorded/);
  // The first tip names the label the held suggestion actually carries.
  assert.match(replay[0]!.body, /A check holds this/i);
  // Signed in, a project is saved to the account as well.
  assert.match(replay[1]!.body, /stays in this browser until you sign in; then your account/);
});

test("the guide shows until it is dismissed, and when storage is blocked", () => {
  assert.equal(
    firstRunVisible(() => null),
    true,
  );
  assert.equal(
    firstRunVisible(() => "1"),
    false,
  );
  assert.equal(
    firstRunVisible(() => {
      throw new Error("blocked");
    }),
    true,
  );
});
