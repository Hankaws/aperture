import assert from "node:assert/strict";
import { test } from "node:test";
import type { CheckRow } from "../workspace/checks.ts";
import type { MappedFolder } from "./change-map.ts";
import { CARD_FILES, CARD_ROWS, resultCard, wrapText } from "./result-card.ts";

const pull = {
  owner: "acme",
  repo: "web app",
  number: 12,
  title: "Fix the  login\nform",
  author: "ana",
  agent: "Devin",
};
const row = (id: string, status: CheckRow["status"], detail = `${id} detail`): CheckRow =>
  ({ id, label: id, status, detail }) as CheckRow;
const folder = (statuses: MappedFolder["files"][number]["status"][]): MappedFolder => ({
  dir: "src/",
  status: "pass",
  files: statuses.map((status, i) => ({
    path: `src/${i}.ts`,
    name: `${i}.ts`,
    change: "modified",
    status,
    checks: [],
    added: 1,
    removed: 0,
  })),
});

test("the card says what the result says: where, who, the verdict in the editor's words, the checks", () => {
  const card = resultCard({
    pull,
    rows: [row("Parses", "pass"), row("Types", "fail", "2 errors\nin a.ts"), row("Tests", "skip")],
    verdict: "red",
    url: "https://aperturesais.grok.me/check?pr=acme/web-app/12",
  });
  assert.equal(card.where, "acme/web app #12");
  assert.equal(card.by, "by ana, written by Devin");
  assert.equal(card.headline, "Held back: this pull request fails 1 of 2 checks");
  assert.deepEqual(card.rows[1], { status: "fail", label: "Types", detail: "2 errors in a.ts" });
  assert.equal(card.moreRows, "");
  assert.equal(card.url, "aperturesais.grok.me/check?pr=acme/web-app/12");
  assert.equal(card.fileName, "aperture-check-acme-web-app-12.png", "no spaces in the file's name");
  assert.equal(card.filesNote, "", "no change picture, no strip");
  assert.equal(
    card.shareText,
    "acme/web app#12: Held back: this pull request fails 1 of 2 checks. https://aperturesais.grok.me/check?pr=acme/web-app/12",
    "shared with the full link, so it opens",
  );
});

test("rows past the card's room are counted, and the files go red first, then amber, then the rest", () => {
  const rows = Array.from({ length: CARD_ROWS + 2 }, (_, i) => row(`c${i}`, "pass"));
  const card = resultCard({
    pull: { ...pull, agent: null, author: "" },
    rows,
    verdict: "clear",
    map: [folder(["pass", "warn"]), folder(["pass", "fail", "warn"])],
    url: "http://localhost:3000/check?pr=a/b/1",
  });
  assert.equal(card.rows.length, CARD_ROWS);
  assert.equal(card.moreRows, "and 2 more checks");
  assert.equal(card.by, "by someone");
  assert.deepEqual(card.files, ["fail", "warn", "warn", "pass", "pass"]);
  assert.equal(card.filesNote, "5 files changed: 1 red, 2 to look at");
});

test("a big change draws its first files and says so", () => {
  const card = resultCard({
    pull,
    rows: [],
    verdict: "clear",
    map: [folder(Array(CARD_FILES + 5).fill("pass"))],
    url: "x",
  });
  assert.equal(card.files.length, CARD_FILES);
  assert.equal(card.filesNote, `${CARD_FILES + 5} files changed (first ${CARD_FILES} drawn)`);
});

const chars = (s: string) => s.length;

test("text wraps by words, stops at the lines it has, and ends in … when it goes on", () => {
  assert.deepEqual(wrapText("one two three", 20, chars, 2), ["one two three"]);
  assert.deepEqual(wrapText("one two three four", 9, chars, 3), ["one two", "three", "four"]);
  const cut = wrapText("one two three four five", 9, chars, 2);
  assert.deepEqual(cut, ["one two", "three…"]);
  assert.ok(cut.every((line) => line.length <= 9));
});

test("a word wider than the line is cut rather than spilling off the card", () => {
  const lines = wrapText("a superlongunbrokenpathname.ts", 10, chars, 2);
  assert.ok(
    lines.every((line) => line.length <= 10),
    JSON.stringify(lines),
  );
  assert.ok(lines.at(-1)!.endsWith("…"));
});

test("a re-check that moved says how on the picture and in the shared text; one that did not says nothing", () => {
  const base = {
    pull,
    rows: [row("Parses", "pass"), row("Types", "pass")],
    verdict: "clear" as const,
    url: "https://aperturesais.grok.me/check?pr=acme/web-app/12",
  };
  const better = resultCard({
    ...base,
    since: {
      tone: "better",
      text: "Since your last check yesterday: was 2 red, now nothing red.",
      shared: "Was 2 red yesterday, now nothing red.",
      changes: ["Types: was red, now passed"],
    },
  });
  assert.deepEqual(better.since, { tone: "better", text: "Was 2 red yesterday, now nothing red." });
  assert.equal(
    better.shareText,
    "acme/web app#12: Nothing fails: all 2 checks passed. Was 2 red yesterday, now nothing red. https://aperturesais.grok.me/check?pr=acme/web-app/12",
  );
  const same = resultCard({
    ...base,
    since: {
      tone: "same",
      text: "Same as your last check just now: nothing red.",
      shared: "Same as just now: nothing red.",
      changes: [],
    },
  });
  assert.equal(same.since, null);
  assert.equal(same.shareText, resultCard(base).shareText);
  assert.equal(resultCard(base).since, null);
});
