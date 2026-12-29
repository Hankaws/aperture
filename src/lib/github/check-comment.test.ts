import assert from "node:assert/strict";
import { test } from "node:test";
import { checkCommentMarkdown } from "./check-comment.ts";
import { verdictOf } from "./check-summary.ts";
import type { CheckRow } from "../workspace/checks.ts";

const pull = { owner: "acme", repo: "shop", number: 42 };
const row = (status: CheckRow["status"], label: string, detail = ""): CheckRow => ({
  id: "parse",
  label,
  status,
  detail,
});

function comment(rows: CheckRow[], extra: { ci?: string; notChecked?: string[] } = {}) {
  return checkCommentMarkdown({ pull, rows, verdict: verdictOf(rows), ...extra });
}

const link = "https://aperturesais.grok.me/check?pr=acme/shop/42&from=share";

test("a held-back check copies its verdict, failed findings, and a linked badge", () => {
  assert.equal(
    comment(
      [
        row("warn", "Contracts", "A value is no longer accepted."),
        row("fail", "Types", "src/cart.ts: total is used before it is set."),
        { ...row("skip", "Tests"), evidence: "private evidence" },
      ],
      { ci: "Its own CI: 1 of 2 checks failed", notChecked: ["image.png"] },
    ),
    [
      "**Aperture Check: Held back**",
      "",
      "**Summary:** This pull request fails 1 of 2 checks.",
      "",
      "- ✗ **Types**: src/cart.ts: total is used before it is set.",
      "- ! **Contracts**: A value is no longer accepted.",
      "",
      "1 check could not run here. 1 file was not read. Its own CI: 1 of 2 checks failed.",
      "",
      "[![Checked by Aperture: held back](https://aperturesais.grok.me/badges/agent-check-red.svg)](" +
        link +
        ")",
      "",
      "[See the full check](" +
        link +
        ") · [Check a pull request with Aperture](https://aperturesais.grok.me/check)",
      "",
    ].join("\n"),
  );
});

test("clear checks and warnings get distinct verdicts", () => {
  const clear = comment([row("pass", "Parses", "3 files parse.")]);
  assert.match(clear, /^\*\*Aperture Check: Nothing fails\*\*/);
  assert.match(clear, /Nothing fails: the 1 check passed\./);
  assert.match(clear, /agent-check-clear\.svg/);
  assert.doesNotMatch(clear, /3 files parse/);

  const warning = comment([row("warn", "Contracts", "Look at this change.")]);
  assert.match(warning, /^\*\*Aperture Check: Worth a look\*\*/);
  assert.match(warning, /- ! \*\*Contracts\*\*: Look at this change\./);
  assert.match(warning, /agent-check-clear\.svg/);
});

test("a check where nothing ran does not show a passing badge", () => {
  for (const rows of [[], [row("skip", "Tests")]]) {
    const body = comment(rows);
    assert.match(body, /^\*\*Aperture Check: Nothing checked\*\*/);
    assert.match(body, /Nothing to check here\./);
    assert.doesNotMatch(body, /agent-check-clear\.svg/);
    assert.ok(body.includes(link));
  }
});

test("long comments stay short and untrusted details stay plain text", () => {
  const rows = [
    row("fail", "Types", "<script>\n[click](https://example.com) **bold** & more"),
    row("fail", "Imports", "x".repeat(400)),
    row("fail", "Safety", "Third"),
    row("warn", "Contracts", "Fourth"),
  ];
  rows[0]!.evidence = "do not share this evidence";
  const body = comment(rows);
  assert.ok(
    body.includes("&lt;script&gt; \\[click\\](https://example.com) \\*\\*bold\\*\\* &amp; more"),
  );
  assert.doesNotMatch(body, /<script>|do not share this evidence|Fourth/);
  assert.match(body, /…/);
  assert.match(body, /- 1 more in the full check\./);
});
