import assert from "node:assert/strict";
import { test } from "node:test";
import { PrivacyModePolicy } from "./privacy-mode.ts";
import { EnterpriseBoundary, PrivacyScope } from "./privacy-mode.server.ts";
import { autoContextPaths, formatAutoContext } from "../agent/auto-context.ts";
import { expandMentions } from "../workspace/mentions.ts";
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

const conversation = (): ChatMessage[] => [
  {
    role: "system",
    content: "You are Aperture. Propose edits; the person presses Apply.",
    cache: true,
  },
  {
    role: "user",
    content: `Workspace files:\nsrc/payroll.ts\nsrc/db.ts\n\nRepo map:\nsrc/payroll.ts: payAll\n\nAuto-context (open tabs and recently viewed):\n### src/payroll.ts\n${FILES["src/payroll.ts"]}`,
    cache: true,
  },
  { role: "user", content: "Earlier: please keep the payroll code private." },
  {
    role: "assistant",
    content: "Reading the file.",
    tool_calls: [
      {
        id: "c1",
        type: "function",
        function: { name: "read_file", arguments: '{"path":"src/payroll.ts"}' },
      },
    ],
  },
  { role: "tool", tool_call_id: "c1", content: FILES["src/payroll.ts"] },
  {
    role: "user",
    content:
      "Spec: add a function totalPay(rows) that sums row.amount and returns 0 for an empty list.",
    images: [{ name: "screen.png", mediaType: "image/png", data: "iVBORw0KGgo=" }],
  },
  {
    role: "user",
    content: `File: src/payroll.ts L2-L2\n\nInstruction: rename it\n\nSelected code:\n${SECRET_LINE}`,
  },
];

const company = PrivacyModePolicy.companyFromAgent({
  files: Object.entries(FILES).map(([path, content]) => ({ path, content })),
  selection: { text: SECRET_LINE },
});

test("Enterprise withholds every raw company file, snippet, diff, tool result and picture", () => {
  const out = EnterpriseBoundary.outbound(conversation(), {
    mode: "enterprise_spec_only",
    company,
  });
  const wire = JSON.stringify(out);
  for (const leak of [
    SECRET_LINE,
    "loadCompanyLedger",
    "select salary from payroll",
    "connectToInternalCompanyDatabase",
    "project-nightingale-launch-plan",
    "Workspace files:",
    "Repo map:",
    "iVBORw0KGgo=",
  ]) {
    assert.ok(!wire.includes(leak), `leaked: ${leak}`);
  }
  assert.equal(out[4]!.content, PrivacyModePolicy.NOTICE);
  assert.ok(out[5]!.content?.includes(PrivacyModePolicy.NOTICE));
  assert.equal(out[5]!.images, undefined);
});

test("Enterprise still sends the specification the person wrote and Aperture's system prompt", () => {
  const out = EnterpriseBoundary.outbound(conversation(), {
    mode: "enterprise_spec_only",
    company,
  });
  assert.equal(out[0]!.content, "You are Aperture. Propose edits; the person presses Apply.");
  assert.ok(
    out[5]!.content?.startsWith(
      "Spec: add a function totalPay(rows) that sums row.amount and returns 0 for an empty list.",
    ),
  );
  assert.equal(out[2]!.content, "Earlier: please keep the payroll code private.");
});

test("Enterprise withholds a company line pasted into a later message, and part of a long line", () => {
  const part = SECRET_LINE.slice(5, 50);
  const out = EnterpriseBoundary.outbound(
    [
      { role: "user", content: `Use this: ${SECRET_LINE}` },
      { role: "assistant", content: `I saw ${part} earlier` },
    ],
    { mode: "enterprise_spec_only", company },
  );
  assert.ok(!JSON.stringify(out).includes("loadCompanyLedger"));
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
