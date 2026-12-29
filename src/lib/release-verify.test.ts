import { test } from "node:test";
import assert from "node:assert/strict";
import {
  builtFrom,
  builtFromNotes,
  releaseBuiltFrom,
  compareVersions,
  judgeAction,
  judgeApp,
  judgeSite,
  newerPublished,
  report,
  REBUILD_GRACE_HOURS,
  type ActionFacts,
  skippedVersions,
  waitingVersions,
} from "./release-verify.ts";

const BUILD = "Build dist from Hankaws/aperture@705962ccfe260fa9d9e416f49badd002a883ab46";
const NOW = Date.parse("2026-12-25T14:30:00Z");

function action(over: Partial<ActionFacts> = {}): ActionFacts {
  return {
    name: "Aperture Agent Check",
    repo: "Hankaws/aperture-agent-check",
    latest: { tag: "v1.3", commit: "8314ee5aaaaaaaa" },
    major: { tag: "v1", commit: "8314ee5aaaaaaaa" },
    message: BUILD,
    staleFiles: [],
    against: "v0.28.0",
    ...over,
  };
}

test("a build commit names the Aperture commit it was built from", () => {
  assert.equal(builtFrom(BUILD), "705962ccfe260fa9d9e416f49badd002a883ab46");
  assert.equal(builtFrom("Merge pull request #4 from Hankaws/claude/x"), null);
  assert.equal(builtFrom(null), null);
});

test("versions sort newest first, numerically", () => {
  assert.deepEqual(["0.9.0", "0.28.0", "v0.27.1", "0.27.0"].sort(compareVersions), [
    "0.28.0",
    "v0.27.1",
    "0.27.0",
    "0.9.0",
  ]);
});

test("a release on its build, with v1 on it and nothing stale, is fine", () => {
  const r = report(judgeAction(action()));
  assert.equal(r.failed, false);
  assert.equal(
    r.text,
    "✓ Aperture Agent Check: v1.3 is a build of aperture@705962c, current with v0.28.0, and v1 is on it.",
  );
});

test("this week, Agent Check v1.3 was tagged before its build finished: on the merge commit", () => {
  const findings = judgeAction(
    action({
      latest: { tag: "v1.3", commit: "7cb35e7aaaaaaaa" },
      major: { tag: "v1", commit: "7cb35e7aaaaaaaa" },
      message: "Merge pull request #4 from Hankaws/claude/modest-albattani-qtkvuu",
      staleFiles: null,
    }),
  );
  assert.deepEqual(
    findings.map((f) => f.level),
    ["fail"],
  );
  assert.match(findings[0]!.text, /v1\.3 is on 7cb35e7, which is not a build commit/);
  assert.match(findings[0]!.text, /move v1\.3 to the commit "Build from Aperture" made/);
});

test("this week, Aperture Bot v1.15 was published by hand on the old build: stale, and v1 with it", () => {
  const findings = judgeAction(
    action({
      name: "Aperture Bot",
      latest: { tag: "v1.15", commit: "f14de01aaaaaaaa" },
      major: { tag: "v1", commit: "f14de01aaaaaaaa" },
      message: "Build dist from Hankaws/aperture@781d57b0000",
      staleFiles: ["src/lib/workspace/safety.ts", "src/lib/workspace/checks.ts"],
    }),
  );
  assert.equal(findings.length, 1);
  assert.equal(
    findings[0]!.text,
    'Aperture Bot v1.15 was built from aperture@781d57b, and 2 files it bundles have changed by v0.28.0: src/lib/workspace/safety.ts, src/lib/workspace/checks.ts. Run "Build from Aperture" with that release and publish the next version.',
  );
});

test("v1 left behind the newest release is a failure, with the command that fixes it", () => {
  const findings = judgeAction(action({ major: { tag: "v1", commit: "86f8811aaaaaaaa" } }));
  assert.equal(findings.length, 1);
  assert.match(findings[0]!.text, /v1 is on 86f8811, not on v1\.3 \(8314ee5\)/);
  assert.match(findings[0]!.text, /git tag -f v1 v1\.3 && git push -f origin v1$/);
  assert.match(judgeAction(action({ major: null }))[0]!.text, /there is no v1 tag/);
});

test("many stale files are counted, not all listed", () => {
  const files = Array.from({ length: 8 }, (_, i) => `src/lib/f${i}.ts`);
  assert.match(
    judgeAction(action({ staleFiles: files }))[0]!.text,
    /8 files it bundles have changed .*f4\.ts and 3 more\./,
  );
});

test("no release at all is said, not failed", () => {
  assert.deepEqual(judgeAction(action({ latest: null })), [
    { level: "warn", text: "Aperture Agent Check: no published release to check." },
  ]);
});

test("Aperture: a version skipped between published ones fails; merged and not yet published only warns", () => {
  const skipped = judgeApp({
    version: "0.28.0",
    changelog: ["0.28.0", "0.27.0", "0.26.0"],
    published: ["v0.28.0", "v0.26.0"],
    versionAtTag: {},
  });
  assert.deepEqual(
    skipped.map((f) => f.level),
    ["fail"],
  );
  assert.equal(
    skipped[0]!.text,
    "Aperture 0.27.0 was never published, though 0.28.0 was. Publish it, without making it the latest: npm run -s release:publish -- --all",
  );

  const waiting = judgeApp({
    version: "0.29.0",
    changelog: ["0.29.0", "0.28.0"],
    published: ["v0.28.0"],
    versionAtTag: { "v0.28.0": "0.28.0" },
  });
  assert.deepEqual(
    waiting.map((f) => f.level),
    ["ok", "warn"],
  );
  assert.equal(
    waiting[1]!.text,
    "Aperture 0.29.0 is merged but not published yet: npm run -s release:publish -- 0.29.0",
  );
  assert.equal(report(waiting).failed, false);
});

test("Aperture: two merged releases waiting are named, to publish oldest first", () => {
  const findings = judgeApp({
    version: "0.52.0",
    changelog: ["0.52.0", "0.51.0", "0.50.9"],
    published: ["v0.50.9"],
    versionAtTag: { "v0.50.9": "0.50.9" },
  });
  assert.deepEqual(
    findings.map((f) => f.level),
    ["ok", "warn"],
  );
  assert.equal(
    findings[1]!.text,
    "Aperture 0.51.0 and 0.52.0 are merged but not published yet. Publish them oldest first, or 0.51.0 counts as never published once a newer one is out: npm run -s release:publish -- --all",
  );
  assert.equal(report(findings).failed, false);

  // Published out of order: the older one is then the slip, and fails.
  const late = judgeApp({
    version: "0.52.0",
    changelog: ["0.52.0", "0.51.0", "0.50.9"],
    published: ["v0.52.0", "v0.50.9"],
    versionAtTag: {},
  });
  assert.equal(report(late).failed, true);
  assert.match(late[0]!.text, /0\.51\.0 was never published, though 0\.52\.0 was/);
});

test("Aperture: a tag on a commit whose package.json says another version fails", () => {
  const wrong = judgeApp({
    version: "0.28.0",
    changelog: ["0.28.0"],
    published: ["v0.28.0"],
    versionAtTag: { "v0.28.0": "0.27.0" },
  });
  assert.equal(report(wrong).failed, true);
  assert.match(wrong[0]!.text, /v0\.28\.0 is tagged on a commit whose package\.json says 0\.27\.0/);
});

test("Aperture: old versions that never went out are said once, as a warning, not a failure", () => {
  const findings = judgeApp({
    version: "0.28.0",
    changelog: ["0.28.0", "0.27.0", "0.26.0", "0.23.0", "0.22.0", "0.21.0", "0.3.0", "0.2.0"],
    published: ["v0.28.0", "v0.27.0", "v0.26.0", "v0.22.0", "v0.2.0"],
    versionAtTag: { "v0.28.0": "0.28.0" },
  });
  assert.deepEqual(
    findings.map((f) => f.level),
    ["ok", "warn"],
  );
  assert.equal(findings[0]!.text, "Aperture: v0.28.0 is the newest release.");
  assert.equal(
    findings[1]!.text,
    "Older Aperture versions in CHANGELOG.md were never published: 0.23.0, 0.21.0, 0.3.0. Publish them, none becoming the latest, with npm run -s release:publish -- <version>, or leave them.",
  );
  assert.equal(report(findings).failed, false);
});

// Agent Check v1.9: built from v0.34.0, whose only bundled change the bundler dropped, so the build
// made no commit and the tag went on the v0.33.0 build commit. Its notes say what it was built from.
const NOTES =
  "Built from [Hankaws/aperture@6b8809a](https://github.com/Hankaws/aperture/commit/6b8809aaf7b70515786b35ed5d29c0835156c4f0). See its [changelog](https://github.com/Hankaws/aperture/blob/6b8809aaf7b70515786b35ed5d29c0835156c4f0/CHANGELOG.md).";

test("a release's notes say what it was built from, before its commit does", () => {
  assert.equal(builtFromNotes(NOTES), "6b8809aaf7b70515786b35ed5d29c0835156c4f0");
  assert.equal(builtFromNotes("Fixes a typo."), null);
  assert.equal(builtFromNotes(null), null);
  const old =
    "Build dist from Hankaws/aperture@1b367670a34cd6efbfea1666c0cb2a6c024de6ad\n\nAsked for: v0.33.0";
  assert.equal(
    releaseBuiltFrom({ message: old, notes: NOTES }),
    "6b8809aaf7b70515786b35ed5d29c0835156c4f0",
  );
  // An older release, from before the notes said so: its commit.
  assert.equal(
    releaseBuiltFrom({ message: old, notes: "v1.2" }),
    "1b367670a34cd6efbfea1666c0cb2a6c024de6ad",
  );
});

test("a build that changed no file is current when its notes name the live release", () => {
  const findings = judgeAction(
    action({
      latest: { tag: "v1.9", commit: "39312e3aaaaaaaa" },
      major: { tag: "v1", commit: "39312e3aaaaaaaa" },
      message: "Build dist from Hankaws/aperture@1b367670a34cd6efbfea1666c0cb2a6c024de6ad",
      notes: NOTES,
      against: "v0.34.0",
    }),
  );
  assert.deepEqual(findings, [
    {
      level: "ok",
      text: "Aperture Agent Check: v1.9 is a build of aperture@6b8809a, current with v0.34.0, and v1 is on it.",
    },
  ]);
  // Notes do not excuse a tag that is not on a build commit.
  assert.match(
    judgeAction(
      action({ message: "Merge pull request #4 from Hankaws/claude/x", notes: NOTES }),
    )[0]!.text,
    /which is not a build commit/,
  );
});

test("on release day, an action not rebuilt yet only warns, as the run when v0.47.0 was published should have", () => {
  // The check runs the moment a release is published, before anyone can have rebuilt from it.
  const stale = {
    latest: { tag: "v1.16", commit: "8314ee5aaaaaaaa" },
    major: { tag: "v1", commit: "8314ee5aaaaaaaa" },
    message: "Build dist from Hankaws/aperture@cd210bc0000",
    staleFiles: ["src/lib/workspace/tsc-core.ts"],
    against: "v0.47.0",
  };
  const now = judgeAction(action({ ...stale, againstAgeHours: 0.05 }));
  assert.equal(now.length, 1);
  assert.equal(now[0]!.level, "warn");
  assert.match(
    now[0]!.text,
    /publish the next version\. v0\.47\.0 came out under an hour ago, so this only warns until 6 hours after it\.$/,
  );
  assert.equal(report(now).failed, false);
  assert.match(
    judgeAction(action({ ...stale, againstAgeHours: 2.5 }))[0]!.text,
    /came out 2 hours ago/,
  );
  // Past the window, or when the release's age is not known, it fails as before.
  for (const againstAgeHours of [REBUILD_GRACE_HOURS, 30, null, undefined]) {
    const later = judgeAction(action({ ...stale, againstAgeHours }));
    assert.equal(later[0]!.level, "fail", `age ${againstAgeHours}`);
    assert.doesNotMatch(later[0]!.text, /only warns/);
  }
});

test("the release-day window forgives only a rebuild not done yet, not a tag in the wrong place", () => {
  const fresh = { againstAgeHours: 1, staleFiles: ["src/lib/workspace/checks.ts"] };
  const leftBehind = judgeAction(
    action({ ...fresh, major: { tag: "v1", commit: "86f8811aaaaaaaa" } }),
  );
  assert.deepEqual(
    leftBehind.map((f) => f.level),
    ["fail", "warn"],
  );
  assert.equal(report(leftBehind).failed, true);
  const byHand = judgeAction(action({ ...fresh, message: "Merge pull request #12" }));
  assert.equal(byHand[0]!.level, "fail");
});

test("waiting: merged versions newer than every published one, oldest first", () => {
  const changelog = ["0.54.2", "0.54.1", "0.54.0", "0.53.2", "0.52.0", "0.51.0", "0.50.9"];
  assert.deepEqual(waitingVersions(changelog, ["v0.52.0", "v0.50.9"]), [
    "0.53.2",
    "0.54.0",
    "0.54.1",
    "0.54.2",
  ]);
  assert.deepEqual(waitingVersions(changelog, ["v0.54.2"]), []);
  assert.deepEqual(waitingVersions(["0.2.0", "0.1.0", "0.2.0"], []), ["0.1.0", "0.2.0"]);
});

test("skipped: merged versions older than the newest release and newer than the one before, oldest first", () => {
  // 0.54.1 went out with 0.53.0 to 0.54.0 never published; the gap before 0.51.0 is history.
  const changelog = [
    "0.54.2",
    "0.54.1",
    "0.54.0",
    "0.53.2",
    "0.53.1",
    "0.53.0",
    "0.52.0",
    "0.50.3",
  ];
  const published = ["v0.54.1", "v0.52.0", "v0.51.0"];
  assert.deepEqual(skippedVersions(changelog, published), ["0.53.0", "0.53.1", "0.53.2", "0.54.0"]);
  assert.deepEqual(waitingVersions(changelog, published), ["0.54.2"]);
  assert.deepEqual(skippedVersions(changelog, []), []);
});

test("newer published: the newest release out when it is newer than the one asked for", () => {
  const out = ["v0.52.0", "v0.54.1", "v0.51.0"];
  assert.equal(newerPublished("0.53.0", out), "0.54.1");
  assert.equal(newerPublished("0.54.2", out), null);
  assert.equal(newerPublished("0.54.1", out), null);
  assert.equal(newerPublished("0.1.0", []), null);
});

test("live site: healthy on the newest release, or ahead of it, is fine", () => {
  const url = "https://aperturesais.grok.me";
  const ok = (version: string) =>
    judgeSite({
      url,
      health: { status: 200, body: { ok: true, version, problems: [] } },
      released: { version: "0.54.2", ageHours: 30 },
      now: NOW,
    });
  assert.deepEqual(ok("0.54.2"), [
    { level: "ok", text: `The live site (${url}) runs 0.54.2, with every migration run.` },
  ]);
  assert.equal(ok("0.54.3")[0]!.level, "ok");
  assert.match(ok("0.54.3")[0]!.text, /\(0\.54\.2 is the newest release\)/);
});

test("live site: older than the newest release fails, but only warns in its first hour", () => {
  const facts = (ageHours: number | null) => ({
    url: "https://aperturesais.grok.me",
    health: { status: 200, body: { ok: true, version: "0.54.1", problems: [] } },
    released: { version: "0.54.2", ageHours },
    now: NOW,
  });
  const late = judgeSite(facts(5));
  assert.equal(late[0]!.level, "fail");
  assert.match(
    late[0]!.text,
    /runs 0\.54\.1, older than 0\.54\.2, the newest release\. Its deploy did not land/,
  );
  assert.equal(judgeSite(facts(0.5))[0]!.level, "warn");
  assert.equal(report(judgeSite(facts(0.5))).failed, false);
});

test("live site: unhealthy fails with its problems; unreachable only warns", () => {
  const sick = judgeSite({
    url: "https://x.example",
    health: {
      status: 503,
      body: { ok: false, version: "0.54.2", problems: ["A migration has not run: 0025_x.sql."] },
    },
    released: { version: "0.54.2", ageHours: 2 },
    now: NOW,
  });
  assert.deepEqual(
    sick.map((f) => f.level),
    ["fail"],
  );
  assert.match(sick[0]!.text, /is not healthy: A migration has not run: 0025_x\.sql\./);
  const gone = judgeSite({ url: "https://x.example", health: null, released: null, now: NOW });
  assert.equal(gone[0]!.level, "warn");
  const odd = judgeSite({
    url: "https://x.example",
    health: { status: 404, body: null },
    released: null,
    now: NOW,
  });
  assert.equal(odd[0]!.level, "fail");
});

test("live site: it says how long its database takes, and an empty new one is no good news", () => {
  const site = (since: string | null) =>
    judgeSite({
      url: "https://x.example",
      health: {
        status: 200,
        body: { ok: true, version: "0.57.0", problems: [], database: { ms: 14, since } },
      },
      released: null,
      now: NOW,
    });
  const [well] = site("2026-08-14T09:30:00.000Z");
  assert.equal(well!.level, "ok");
  assert.match(well!.text, /with every migration run\. Its database answered in 14 ms\.$/);
  assert.equal(site(null)[0]!.level, "ok");
  const found = site("2026-12-25T14:02:11.000Z");
  assert.deepEqual(
    found.map((f) => f.level),
    ["fail"],
  );
  assert.match(found[0]!.text, /has a new database, first used on 2026-12-25 14:02 UTC\./);
});

test("live site: where copies are made, a missing or old one is told, and says where to look", () => {
  const site = (last: string | null) =>
    judgeSite({
      url: "https://x.example",
      health: { status: 200, body: { ok: true, version: "0.57.0", copies: { last } } },
      released: null,
      now: NOW,
    })[0]!;
  // Two nights that failed are the run's own mails' business.
  assert.equal(site("2026-12-23").level, "ok");
  assert.equal(site("2026-12-22").level, "fail");
  assert.match(site("2026-12-22").text, /is up, but the last copy .* is from 2026-12-22\. Look at/);
  assert.equal(site(null).level, "fail");
  assert.match(site(null).text, /no copy of its database was ever made/);
});

test("live site: a database that fills up is told in steps, while there is time to make room", () => {
  const site = (usedMb: number, allowedMb: number | null, ok = true) =>
    judgeSite({
      url: "https://x.example",
      health: { status: 200, body: { ok, version: "0.57.0", room: { usedMb, allowedMb } } },
      released: null,
      now: NOW,
    });
  assert.equal(site(819, 1024)[0]!.level, "ok");
  assert.equal(site(820, 1024)[0]!.level, "fail");
  assert.match(
    site(820, 1024)[0]!.text,
    /is up, but .* more than 80% full: its host allows 1024 MB/,
  );
  // The same words until the next step: Site watch writes to its issue only when they change.
  assert.equal(site(821, 1024)[0]!.text, site(900, 1024)[0]!.text);
  assert.match(site(930, 1024)[0]!.text, /more than 90% full/);
  assert.equal(site(900, null)[0]!.level, "ok");
  // Full: the health page says that itself.
  assert.equal(site(1020, 1024, false).length, 1);
});
