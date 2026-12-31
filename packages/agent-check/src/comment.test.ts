import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { CheckRow } from "../../../src/lib/workspace/checks.ts";
import { refusalNote, upsertComment } from "./comment.ts";
import { commentPullFromEvent, parseOptions, pullFromEvent } from "./main.ts";
import {
  badgeMarkdown,
  checkLink,
  commentMarkdown,
  COMMENT_MARKER,
  summaryMarkdown,
} from "./report.ts";

const pull = { repo: "acme/shop", number: 42 };
const meta = { changed: 3, deleted: 0, notChecked: [] };
const red: CheckRow[] = [
  { id: "parse", label: "Parses", status: "pass", detail: "3 files parse." },
  {
    id: "imports",
    label: "Imports resolve",
    status: "fail",
    detail: 'src/cart.ts: imports "./prices" | at line 1',
    evidence: "everything",
  },
];
const clear: CheckRow[] = [
  { id: "parse", label: "Parses", status: "pass", detail: "3 files parse." },
];

test("the badge says how it went and links the pull request on Aperture", () => {
  assert.equal(checkLink(pull), "https://aperturesais.grok.me/check?pr=acme/shop/42");
  assert.equal(
    badgeMarkdown("clear", pull),
    "[![Checked by Aperture: nothing red](https://aperturesais.grok.me/badges/agent-check-clear.svg)](https://aperturesais.grok.me/check?pr=acme/shop/42)",
  );
  // A push has no pull request: the badge links Aperture itself.
  assert.match(
    badgeMarkdown("red", null),
    /agent-check-red\.svg\)\]\(https:\/\/aperturesais\.grok\.me\)$/,
  );
  assert.match(
    summaryMarkdown(clear, meta, pull),
    /^### Aperture Agent Check\n\n\[!\[Checked by Aperture: nothing red\]/,
  );
  // A push, or the bot's reply, has no pull request to link: no badge.
  assert.match(
    summaryMarkdown(clear, meta),
    /^### Aperture Agent Check\n\nNothing red on 3 changed files\./,
  );
});

test("the comment leads with the mistake, then the count, and opens this result", () => {
  const body = commentMarkdown(red, meta, pull, "https://github.com/acme/shop/actions/runs/7");
  const lines = body.split("\n");
  assert.equal(lines[0], COMMENT_MARKER);
  assert.match(lines[1]!, /^\[!\[Checked by Aperture: held back\]/);
  assert.equal(lines[3], '**src/cart.ts: imports "./prices" | at line 1.**');
  assert.match(
    body,
    /^<!-- aperture-agent-check -->\n\[!\[Checked by Aperture: held back\][^\n]+\n\n\*\*src\/cart\.ts: imports "\.\/prices" \| at line 1\.\*\*\n\n1 check red on 3 changed files\. Do not merge this as it is\.\n/,
  );
  // A pipe in a detail does not break the table.
  assert.match(
    body,
    /\| ✗ \| Imports resolve \| src\/cart\.ts: imports "\.\/prices" \\\| at line 1 \|/,
  );
  assert.match(
    body,
    /\[See this result\]\(https:\/\/aperturesais\.grok\.me\/check\?pr=acme\/shop\/42\) · \[Everything it found\]\(https:\/\/github\.com\/acme\/shop\/actions\/runs\/7\)\n$/,
  );
  assert.doesNotMatch(body, /everything$/m);
});

test("a compiler's message reads as it was written, and names nobody", () => {
  const rows: CheckRow[] = [
    {
      id: "types",
      label: "Types",
      status: "fail",
      detail:
        "src/__tests__/user.ts: TS2322 at line 3: Type 'Promise<string>' is not assignable to type 'string'. (+1 more)",
      evidence: "Unused '@ts-expect-error' directive.",
    },
    {
      id: "safety",
      label: "Safety",
      status: "warn",
      detail: "Worth a look: src/user.ts hides a type error (@ts-ignore)",
    },
  ];
  const said =
    "src/\\_\\_tests\\_\\_/user.ts: TS2322 at line 3: Type 'Promise&lt;string&gt;' is not assignable to type 'string'.";
  const comment = commentMarkdown(rows, meta, pull, null);
  for (const page of [comment, summaryMarkdown(rows, meta, pull)]) {
    assert.ok(page.includes(`| ✗ | Types | ${said} (+1 more) |`));
    assert.ok(page.includes("src/user.ts hides a type error (`@ts-ignore`) |"));
    assert.doesNotMatch(page, /<string>/);
  }
  assert.ok(comment.includes(`\n**${said} (+1 more).**\n`));
});

test("a clear comment leads with the count and still opens this result", () => {
  const body = commentMarkdown(clear, meta, pull, null);
  assert.match(body, /\*\*Nothing red on 3 changed files\.\*\*/);
  assert.doesNotMatch(body, /Do not merge/);
  assert.match(
    body,
    /\[See this result\]\(https:\/\/aperturesais\.grok\.me\/check\?pr=acme\/shop\/42\)\n$/,
  );
});

test("the pull request comes from the event; a push has none", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-check-event-"));
  const pr = join(dir, "pr.json");
  writeFileSync(
    pr,
    JSON.stringify({ pull_request: { number: 42 }, repository: { full_name: "acme/shop" } }),
  );
  const push = join(dir, "push.json");
  writeFileSync(push, JSON.stringify({ before: "abc", repository: { full_name: "acme/shop" } }));
  assert.deepEqual(pullFromEvent(pr), pull);
  assert.deepEqual(pullFromEvent(join(dir, "missing.json")), null);
  assert.equal(pullFromEvent(push), null);
  assert.equal(pullFromEvent(undefined), null);
});

test("the comment is off unless asked for, and takes the workflow's token", () => {
  const off = parseOptions([], { INPUT_BASE: "main" });
  assert.equal(off.comment, false);
  const on = parseOptions([], {
    INPUT_BASE: "main",
    INPUT_COMMENT: "true",
    "INPUT_GITHUB-TOKEN": "t0k",
  });
  assert.equal(on.comment, true);
  assert.equal(on.token, "t0k");
  assert.equal(parseOptions(["--comment"], { INPUT_BASE: "main" }).comment, true);
});

type Call = { url: string; method: string; body?: string };

type Existing = {
  id: number;
  body: string;
  user?: { type: string };
  author_association?: string;
};

function fakeGithub(existing: Existing[], status = 200) {
  const calls: Call[] = [];
  const impl = (async (url: string | URL, init?: RequestInit) => {
    const call = {
      url: String(url),
      method: init?.method ?? "GET",
      body: init?.body as string | undefined,
    };
    calls.push(call);
    if (status !== 200) return new Response("{}", { status });
    if (call.method === "GET") return Response.json(existing);
    return Response.json({ id: 9 }, { status: call.method === "POST" ? 201 : 200 });
  }) as typeof fetch;
  return { calls, impl };
}

const target = { api: "https://api.github.com", token: "t0k", ...pull };

test("the first run posts the comment; later runs update the same one", async () => {
  const first = fakeGithub([{ id: 1, body: "Looks good to me" }]);
  assert.deepEqual(await upsertComment(target, `${COMMENT_MARKER}\nnew`, first.impl), {
    ok: true,
    action: "created",
  });
  assert.deepEqual(
    first.calls.map((c) => [c.method, c.url]),
    [
      ["GET", "https://api.github.com/repos/acme/shop/issues/42/comments?per_page=100&page=1"],
      ["POST", "https://api.github.com/repos/acme/shop/issues/42/comments"],
    ],
  );
  const later = fakeGithub([
    { id: 1, body: "Looks good to me" },
    { id: 5, body: `${COMMENT_MARKER}\nold`, user: { type: "Bot" }, author_association: "NONE" },
  ]);
  assert.deepEqual(await upsertComment(target, `${COMMENT_MARKER}\nnew`, later.impl), {
    ok: true,
    action: "updated",
  });
  assert.deepEqual(later.calls.at(-1), {
    url: "https://api.github.com/repos/acme/shop/issues/comments/5",
    method: "PATCH",
    body: JSON.stringify({ body: `${COMMENT_MARKER}\nnew` }),
  });
});

test("only a comment the check can have posted is updated: anyone can write its marker", async () => {
  const body = `${COMMENT_MARKER}\nold`;
  const by = (id: number, type: string, author_association: string) => ({
    id,
    body,
    user: { type },
    author_association,
  });
  const strangers = [by(3, "User", "CONTRIBUTOR"), by(4, "User", "NONE"), { id: 5, body }];
  const none = fakeGithub(strangers);
  assert.deepEqual(await upsertComment(target, "new", none.impl), { ok: true, action: "created" });
  assert.equal(none.calls.at(-1)!.method, "POST");
  // With a token of the owner's own, the check's comments are the owner's.
  for (const ours of [by(9, "Bot", "NONE"), by(9, "User", "OWNER")]) {
    const found = fakeGithub([...strangers, ours]);
    assert.deepEqual(await upsertComment(target, "new", found.impl), {
      ok: true,
      action: "updated",
    });
    assert.match(found.calls.at(-1)!.url, /\/comments\/9$/);
  }
});

test("a refusal or a network failure keeps checks unchanged and never exposes details", async () => {
  const refused = fakeGithub([], 403);
  const outcome = await upsertComment(target, "x", refused.impl);
  assert.equal(outcome.ok, false);
  assert.match(!outcome.ok ? outcome.note : "", /keep untrusted PR jobs read-only/);
  assert.match(refusalNote(401), /did not accept the token/);
  const down = (async () => {
    throw new Error("private-marker-must-not-appear");
  }) as unknown as typeof fetch;
  const failed = await upsertComment(target, "x", down);
  assert.deepEqual(failed, {
    ok: false,
    note: "Not posted: could not reach GitHub or read its response. The checks above are unaffected.",
  });
});

test("optional comments require explicit same-repo pull_request identity", () => {
  const dir = mkdtempSync(join(tmpdir(), "agent-check-comment-event-"));
  const event = join(dir, "event.json");
  const identity = { id: 42, full_name: "acme/shop" };
  const pr = { number: 42, head: { repo: identity }, base: { repo: identity } };
  const env = {
    GITHUB_ACTIONS: "true",
    GITHUB_EVENT_NAME: "pull_request",
    GITHUB_REPOSITORY: "acme/shop",
    GITHUB_EVENT_PATH: event,
  };
  writeFileSync(event, JSON.stringify({ repository: identity, pull_request: pr }));
  assert.deepEqual(commentPullFromEvent(env), pull);
  for (const name of ["pull_request_target", "workflow_run", "push", ""]) {
    assert.equal(commentPullFromEvent({ ...env, GITHUB_EVENT_NAME: name }), null);
  }
  for (const changed of [
    { ...pr, head: { repo: { id: 43, full_name: "fork/shop" } } },
    { ...pr, head: { repo: { ...identity, id: 43 } } },
    { ...pr, head: {} },
    { ...pr, base: { repo: { ...identity, full_name: "other/shop" } } },
    { ...pr, number: -1 },
  ]) {
    writeFileSync(event, JSON.stringify({ repository: identity, pull_request: changed }));
    assert.equal(commentPullFromEvent(env), null);
  }
  assert.equal(commentPullFromEvent({ ...env, GITHUB_REPOSITORY: "" }), null);
});
