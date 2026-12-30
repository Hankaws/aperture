import assert from "node:assert/strict";
import { test } from "node:test";
import { PrivacyModePolicy } from "./privacy-mode.ts";
import { EnterpriseBoundary, PrivacyScope } from "./privacy-mode.server.ts";
import { autoContextPaths, formatAutoContext } from "../agent/auto-context.ts";
import { expandMentions } from "../workspace/mentions.ts";
import { PrivacyChoice } from "./privacy-choice.ts";
import { chatMessages } from "../bot/chat.ts";
import { privateMessages } from "../bot/private-chat.ts";
import type { ChatMessage } from "../agent/complete.server.ts";

const SECRET_LINE = "const payrollApiToken = loadCompanyLedger(customerAccountId);";
const FILES = {
  "src/payroll.ts": `import { db } from "./db";\n${SECRET_LINE}\nexport function payAll() { return db.query("select salary from payroll"); }\n`,
  "src/db.ts": "export const db = connectToInternalCompanyDatabase(process.env.DB);\n",
  "src/unrelated.ts":
    "export const unrelatedInternalRoadmap = 'project-nightingale-launch-plan';\n",
};

test("the mode defaults to Standard, a request can ask for Enterprise, and the deployment lock wins", () => {
  assert.equal(PrivacyModePolicy.resolve(undefined, undefined), "standard");
  assert.equal(PrivacyModePolicy.resolve("standard", undefined), "standard");
  assert.equal(
    PrivacyModePolicy.resolve("enterprise_spec_only", undefined),
    "enterprise_spec_only",
  );
  assert.equal(PrivacyModePolicy.resolve("enterprise", ""), "enterprise_spec_only");
  assert.equal(
    PrivacyModePolicy.resolve("standard", "enterprise_spec_only"),
    "enterprise_spec_only",
  );
  assert.equal(PrivacyModePolicy.resolve("nonsense", "nonsense"), "standard");
});

test("Standard sends only minimal snippets: clipped files, a few of them, never unrelated files", () => {
  const big = "x".repeat(10_000) + "\n";
  const files = { ...FILES, "src/big.ts": big, "src/a.ts": "a", "src/b.ts": "b", "src/c.ts": "c" };
  const paths = autoContextPaths({
    activePath: "src/payroll.ts",
    openTabs: ["src/db.ts", "src/a.ts", "src/b.ts", "src/c.ts", "src/big.ts", "src/unrelated.ts"],
    recentPaths: [],
  });
  assert.ok(paths.length <= PrivacyModePolicy.STANDARD_AUTO_FILES);
  const auto = formatAutoContext(["src/big.ts"], files);
  assert.ok(!auto.includes(big.trim()), "a long file is clipped");
  assert.ok(auto.includes("x".repeat(PrivacyModePolicy.STANDARD_AUTO_CLIP)));
  assert.ok(!auto.includes("x".repeat(PrivacyModePolicy.STANDARD_AUTO_CLIP + 1)));
  const attached = expandMentions(["src/big.ts"], files);
  assert.equal(attached[0]!.content.length, PrivacyModePolicy.STANDARD_MENTION_CLIP);
  const some = formatAutoContext(paths, files);
  assert.ok(!some.includes("project-nightingale") || paths.includes("src/unrelated.ts"));
});

const RULES = "You are Aperture. Propose edits; the person presses Apply.";
const SPEC =
  "Spec: add a function totalPay(rows) that sums row.amount and returns 0 for an empty list.";
const conversation = (): ChatMessage[] => [
  {
    role: "system",
    content: `${RULES}\n\nSkills in this project:\n- payroll-run: how the company pays`,
    cache: true,
    spec: RULES,
  },
  {
    role: "user",
    content: `Workspace files:\nsrc/payroll.ts\n\n### src/payroll.ts\n${FILES["src/payroll.ts"]}`,
    cache: true,
  },
  { role: "user", content: "Earlier: please keep the payroll code private.", spec: true },
  { role: "assistant", content: "An answer from before, when Ann,52000 was in the prompt." },
  {
    role: "user",
    content: `The page's element:\n<b>Ann,52000</b>\n\n${SPEC}`,
    images: [{ name: "screen.png", mediaType: "image/png", data: "iVBORw0KGgo=" }],
    spec: SPEC,
  },
  {
    role: "assistant",
    content: "Reading the file.",
    spec: true,
    blocks: [{ type: "thinking", thinking: "I need it.", signature: "signed" }],
    tool_calls: [
      {
        id: "c1",
        type: "function",
        function: { name: "read_file", arguments: '{"path":"src/payroll.ts"}' },
      },
    ],
  },
  { role: "tool", tool_call_id: "c1", content: FILES["src/payroll.ts"] },
  { role: "user", content: "A check is red: src/payroll.ts(3,5): no 'salary' on 'PayrollRow'." },
];

const company = PrivacyModePolicy.companyFromAgent({
  files: Object.entries(FILES).map(([path, content]) => ({ path, content })),
  selection: { text: SECRET_LINE },
});
const enterprise = { mode: "enterprise_spec_only" as const, company };

test("Enterprise sends the person's words, Aperture's rules and this turn's replies, nothing else", () => {
  const sent = conversation();
  const said = sent[5]!;
  const N = PrivacyModePolicy.NOTICE;
  assert.deepEqual(EnterpriseBoundary.outbound(sent, enterprise), [
    { role: "system", cache: true, content: RULES },
    { role: "user", cache: true, content: N },
    { role: "user", content: "Earlier: please keep the payroll code private." },
    { role: "assistant", content: N },
    { role: "user", content: `${SPEC}\n\n${N}` },
    {
      role: "assistant",
      content: said.content,
      blocks: said.blocks,
      tool_calls: said.tool_calls,
    },
    { role: "tool", tool_call_id: "c1", content: N },
    { role: "user", content: N },
  ]);
});

test("Enterprise withholds a message that does not say what of it may go, short lines too", () => {
  for (const role of ["system", "user", "assistant", "tool"] as const) {
    const calls = [
      { id: "c", type: "function" as const, function: { name: "x", arguments: '{"a":"Ann,1"}' } },
    ];
    const out = EnterpriseBoundary.outbound(
      [{ role, content: "Ann,52000", ...(role === "assistant" ? { tool_calls: calls } : {}) }],
      { mode: "enterprise_spec_only", company: [] },
    );
    assert.doesNotMatch(JSON.stringify(out), /Ann/, role);
  }
});

test("Enterprise withholds a company line pasted into the person's own message, and part of one", () => {
  const typed = (content: string) =>
    EnterpriseBoundary.outbound([{ role: "user", content, spec: true }], enterprise)[0]!.content!;
  assert.equal(
    typed(`Use this: ${SECRET_LINE} Thanks`),
    `Use this: ${PrivacyModePolicy.NOTICE} Thanks`,
  );
  assert.doesNotMatch(typed(`I saw ${SECRET_LINE.slice(5, 55)} earlier`), /loadCompanyLedger/);
  assert.equal(typed(SPEC), SPEC);
});

test("text that holds the notice itself does not grow", () => {
  const own = `const notice = "${PrivacyModePolicy.NOTICE}";`;
  const { text } = PrivacyModePolicy.redactText(`Look: ${own}`, PrivacyModePolicy.indexOf([own]));
  assert.equal(text, `Look: ${PrivacyModePolicy.NOTICE}`);
});

test("a browser that keeps nothing still sends as the picker shows", () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const blocked = () => {
    throw new Error("blocked");
  };
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: blocked, setItem: blocked },
  });
  try {
    assert.deepEqual(PrivacyChoice.requestField(), {});
    PrivacyChoice.write("enterprise_spec_only");
    assert.equal(PrivacyChoice.read(), "enterprise_spec_only");
    assert.deepEqual(PrivacyChoice.requestField(), { privacyMode: "enterprise_spec_only" });
    PrivacyChoice.write("standard");
    assert.deepEqual(PrivacyChoice.requestField(), {});
  } finally {
    if (before) Object.defineProperty(globalThis, "localStorage", before);
    else delete (globalThis as { localStorage?: unknown }).localStorage;
  }
});

test("the bot chats mark the person's words, not lessons, memory, files or earlier answers", () => {
  const files = [{ name: "pay.csv", text: "Ann,52000" }] as never;
  const turns = [
    { role: "user" as const, text: "First question" },
    { role: "assistant" as const, text: "It says Bob,61000" },
    { role: "user" as const, text: "Second question" },
  ];
  const memories = [{ id: "m", text: "Acme owes 9" }] as never;
  for (const messages of [
    chatMessages(
      "acme/app",
      "2026-12-29",
      turns,
      null,
      memories,
      { images: [], files },
      [],
      "Cy,48500",
    ),
    privateMessages(turns, "2026-12-29", memories, null, { images: [], files }),
  ]) {
    const wire = JSON.stringify(
      EnterpriseBoundary.outbound(messages, { mode: "enterprise_spec_only", company: [] }),
    );
    assert.doesNotMatch(wire, /Ann|Bob|Cy,|Acme owes/);
    assert.match(wire, /First question/);
    assert.match(wire, /Second question/);
  }
});

test("Standard leaves the conversation unchanged", () => {
  const messages = conversation();
  assert.equal(EnterpriseBoundary.outbound(messages, { mode: "standard", company }), messages);
});

test("the scope carries the request's mode, and the deployment lock cannot be loosened", async () => {
  const before = process.env.APERTURE_PRIVACY_MODE;
  try {
    delete process.env.APERTURE_PRIVACY_MODE;
    const input = {
      privacyMode: "enterprise_spec_only",
      files: [{ path: "src/payroll.ts", content: FILES["src/payroll.ts"] }],
    };
    const inside = PrivacyScope.runForAgent(input, () => PrivacyScope.current());
    assert.equal(inside.mode, "enterprise_spec_only");
    assert.deepEqual(inside.company, [FILES["src/payroll.ts"]]);
    assert.equal(PrivacyScope.current().mode, "standard");

    process.env.APERTURE_PRIVACY_MODE = "enterprise_spec_only";
    const locked = PrivacyScope.runForAgent({ privacyMode: "standard", files: [] }, () =>
      PrivacyScope.current(),
    );
    assert.equal(locked.mode, "enterprise_spec_only");
    assert.equal(PrivacyScope.current().mode, "enterprise_spec_only");
  } finally {
    if (before === undefined) delete process.env.APERTURE_PRIVACY_MODE;
    else process.env.APERTURE_PRIVACY_MODE = before;
  }
});
