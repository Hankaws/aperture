import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import {
  GROUPS,
  inlineParts,
  latestVersion,
  parseChangelog,
  parseHeading,
  recentSections,
  releaseNotes,
  sectionLabel,
} from "./changelog.ts";

const FILE = readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8");
const PACKAGE = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as {
  version: string;
};

test("parseChangelog reads sections, groups and wrapped items", () => {
  const log = parseChangelog(
    [
      "# Changelog",
      "",
      "Intro line one",
      "continues.",
      "",
      "## Unreleased",
      "",
      "### Added",
      "",
      "- First item",
      "  wraps here.",
      "- Second item.",
      "",
      "## 2026-10-05",
      "",
      "### Fixed",
      "",
      "- A fix.",
    ].join("\n"),
  );
  assert.equal(log.intro, "Intro line one continues.");
  assert.deepEqual(log.sections, [
    {
      title: "Unreleased",
      groups: [{ title: "Added", items: ["First item wraps here.", "Second item."] }],
    },
    { title: "2026-10-05", groups: [{ title: "Fixed", items: ["A fix."] }] },
  ]);
});

test("inlineParts keeps bold, code and https links, and nothing else", () => {
  assert.deepEqual(
    inlineParts("**Hooks.** Run `npm test` ([#22](https://github.com/x/y/pull/22))."),
    [
      { kind: "bold", text: "Hooks." },
      { kind: "text", text: " Run " },
      { kind: "code", text: "npm test" },
      { kind: "text", text: " (" },
      { kind: "link", text: "#22", href: "https://github.com/x/y/pull/22" },
      { kind: "text", text: ")." },
    ],
  );
  // Code inside bold words, also code with stars in it, does not end them.
  assert.deepEqual(inlineParts("**Reads `export * from` and `a ** b`.** More."), [
    { kind: "bold", text: "Reads `export * from` and `a ** b`." },
    { kind: "text", text: " More." },
  ]);
  assert.deepEqual(inlineParts("[bad](javascript:alert(1))"), [
    { kind: "text", text: "bad" },
    { kind: "text", text: ")" },
  ]);
});

test("sectionLabel writes a date out, with its version, and leaves Unreleased alone", () => {
  assert.equal(sectionLabel("2026-10-05"), "5 October 2026");
  assert.equal(sectionLabel("0.2.0 - 2026-10-05"), "0.2.0 · 5 October 2026");
  assert.equal(sectionLabel("Unreleased"), "Unreleased");
  assert.deepEqual(parseHeading("0.2.0 - 2026-10-05"), { version: "0.2.0", date: "2026-10-05" });
  assert.deepEqual(parseHeading("2026-10-04"), { version: null, date: "2026-10-04" });
  assert.deepEqual(parseHeading("Unreleased"), { version: null, date: null });
});

test("releaseNotes gathers every line down to the previous version, grouped in order", () => {
  const log = parseChangelog(
    [
      "## Unreleased",
      "### Added",
      "- Not out yet.",
      "## 0.3.0 - 2026-10-20",
      "### Fixed",
      "- A fix.",
      "## 2026-10-12",
      "### Added",
      "- A feature.",
      "### Fixed",
      "- An older fix.",
      "## 0.2.0 - 2026-10-05",
      "### Added",
      "- Belongs to 0.2.0.",
    ].join("\n"),
  );
  assert.equal(latestVersion(log), "0.3.0");
  assert.equal(
    releaseNotes(log, "0.3.0"),
    "### Added\n\n- A feature.\n\n### Fixed\n\n- A fix.\n- An older fix.",
  );
  assert.equal(releaseNotes(log, "0.2.0"), "### Added\n\n- Belongs to 0.2.0.");
  assert.equal(releaseNotes(log, "9.9.9"), null);
  assert.equal(latestVersion(parseChangelog("## Unreleased\n### Added\n- x")), null);
});

test("CHANGELOG.md keeps its shape: Unreleased first, then dates newest first", () => {
  const log = parseChangelog(FILE);
  assert.equal(log.sections[0]?.title, "Unreleased");
  const headings = log.sections.slice(1).map((section) => section.title);
  for (const title of headings)
    assert.ok(parseHeading(title).date, `"${title}" is not "YYYY-MM-DD" or "X.Y.Z - YYYY-MM-DD"`);
  const dates = headings.map((title) => parseHeading(title).date!);
  assert.deepEqual(dates, [...dates].sort().reverse(), "dates run newest first");
  // A day's changes share one heading, but two versions can be released on the same day.
  const days = headings.filter((title) => !parseHeading(title).version);
  assert.equal(new Set(days).size, days.length, "one undated-version heading per day");
  const versions = headings.flatMap((title) => parseHeading(title).version ?? []);
  const sorted = [...versions].sort((a, b) => {
    const [x, y] = [a, b].map((v) => v.split(".").map(Number));
    return y![0]! - x![0]! || y![1]! - x![1]! || y![2]! - x![2]!;
  });
  assert.deepEqual(versions, sorted, "versions run newest first");
  assert.equal(new Set(versions).size, versions.length, "each version released once");
  for (const section of log.sections) {
    for (const group of section.groups) {
      assert.ok(GROUPS.includes(group.title), `unknown group "${group.title}"`);
      assert.ok(group.items.length > 0, `${section.title} › ${group.title} is empty`);
    }
  }
});

test("every pull request CHANGELOG.md links is one of this repository's", () => {
  const links = [...FILE.matchAll(/\]\((https:\/\/[^)]+)\)/g)].map((match) => match[1]!);
  assert.ok(links.length > 0);
  for (const link of links)
    assert.match(link, /^https:\/\/github\.com\/Hankaws\/aperture\/pull\/\d+$/);
  // A dated entry names its pull request; only Unreleased may hold a line that has none yet.
  for (const section of parseChangelog(FILE).sections.slice(1)) {
    for (const group of section.groups) {
      for (const item of group.items)
        assert.match(item, /\[#\d+\]\(/, `no pull request on: ${item.slice(0, 60)}`);
    }
  }
});

test("package.json's version is the newest one CHANGELOG.md releases", () => {
  assert.equal(
    PACKAGE.version,
    latestVersion(parseChangelog(FILE)),
    "bump package.json and the changelog's version heading together",
  );
});

/** Releases since this one keep their notes in docs/releases (AGENTS.project.md, "Releasing a version"). */
const NOTES_SINCE = [0, 13, 0];
const atLeast = (version: string, floor: number[]) => {
  const v = version.split(".").map(Number);
  for (let i = 0; i < 3; i += 1) if (v[i] !== floor[i]) return v[i]! > floor[i]!;
  return true;
};

test("every release from 0.13.0 has its notes in docs/releases, with a summary and every line it shipped", () => {
  const log = parseChangelog(FILE);
  const dir = new URL("../../docs/releases/", import.meta.url);
  const files = new Set(readdirSync(dir).filter((name) => name.endsWith(".md")));
  const versions = log.sections.flatMap((section) => parseHeading(section.title).version ?? []);
  for (const version of versions.filter((v) => atLeast(v, NOTES_SINCE))) {
    const name = `${version}.md`;
    assert.ok(
      files.has(name),
      `docs/releases/${name} is missing: add the release notes in the release pull request`,
    );
    const notes = readFileSync(new URL(name, dir), "utf8");
    const lines = releaseNotes(log, version)!;
    assert.ok(
      notes.includes(lines),
      `docs/releases/${name} does not hold ${version}'s changelog lines as they are now`,
    );
    assert.ok(
      notes.indexOf(lines) > 0 && notes.slice(0, notes.indexOf(lines)).trim(),
      `docs/releases/${name} has no summary above the changelog lines`,
    );
    files.delete(name);
  }
  assert.deepEqual(
    [...files],
    [],
    "notes in docs/releases for a version CHANGELOG.md does not have",
  );
});

test("/changelog shows Unreleased and the newest releases, and counts them all", () => {
  const log = parseChangelog(
    [
      "# Changelog",
      "",
      "## Unreleased",
      "",
      "### Added",
      "",
      "- Coming next.",
      "",
      "## 0.3.0 - 2026-12-03",
      "",
      "### Added",
      "",
      "- Third.",
      "",
      "## 0.2.0 - 2026-12-02",
      "",
      "### Added",
      "",
      "- Second.",
      "",
      "## 0.1.0 - 2026-12-01",
      "",
      "### Added",
      "",
      "- First.",
      "",
    ].join("\n"),
  );
  const two = recentSections(log, 2);
  assert.deepEqual(
    two.sections.map((s) => s.title),
    ["Unreleased", "0.3.0 - 2026-12-03", "0.2.0 - 2026-12-02"],
  );
  assert.equal(two.shown, 2);
  assert.equal(two.releases, 3);
  const all = recentSections(log, Infinity);
  assert.equal(all.sections.length, 4);
  assert.equal(all.shown, all.releases);
});

test("the early days, dated without a version, count as releases and are not always shown", () => {
  const log = parseChangelog(
    "## 0.1.0 - 2026-12-02\n\n### Added\n\n- First.\n\n## 2026-12-01\n\n### Added\n\n- Day one.\n",
  );
  const one = recentSections(log, 1);
  assert.deepEqual(
    one.sections.map((s) => s.title),
    ["0.1.0 - 2026-12-02"],
  );
  assert.equal(one.releases, 2);
});

test("an empty Unreleased is left out, as right after a release", () => {
  const log = parseChangelog(
    "# Changelog\n\n## Unreleased\n\n## 0.1.0 - 2026-12-01\n\n### Added\n\n- First.\n",
  );
  assert.deepEqual(
    recentSections(log, 12).sections.map((s) => s.title),
    ["0.1.0 - 2026-12-01"],
  );
});

test("the real CHANGELOG.md: the newest twelve releases, the newest first", () => {
  const log = parseChangelog(readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8"));
  const view = recentSections(log, 12);
  assert.equal(view.shown, 12);
  assert.ok(view.releases > 12);
  assert.equal(
    parseHeading(view.sections.find((s) => parseHeading(s.title).version)!.title).version,
    latestVersion(log),
  );
});
