import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "rolldown";
import type { ChatMessage, Completion } from "./complete.server.ts";
import type { AgentStreamEvent } from "./events.ts";
import type { LoopHost } from "./loop.ts";
import type { AgentInput } from "./types.ts";
import { PrivacyModePolicy } from "../security/privacy-mode.ts";
import { EnterpriseBoundary } from "../security/privacy-mode.server.ts";

const root = fileURLToPath(new URL("../../..", import.meta.url));

/** The loop uses the app's `@/` paths, which only a bundler resolves. Its error classes come along. */
async function load() {
  const cache = join(root, "node_modules/.cache");
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, "loop-replies-test-"));
  after(() => rmSync(dir, { recursive: true, force: true }));
  const here = dirname(fileURLToPath(import.meta.url));
  await build({
    input: { loop: join(here, "loop.ts"), failure: join(here, "provider-failure.ts") },
    platform: "node",
    cwd: root,
    external: ["typescript"],
    output: { dir, format: "esm", entryFileNames: "[name].mjs" },
    logLevel: "silent",
  });
  const from = (name: string) => import(pathToFileURL(join(dir, name)).href);
  const { runLoop } = (await from("loop.mjs")) as typeof import("./loop.ts");
  const { ProviderFailure } = (await from("failure.mjs")) as typeof import("./provider-failure.ts");
  return { runLoop, ProviderFailure };
}
const { runLoop, ProviderFailure } = await load();

const FILE = "export const price = 1;\nexport const name = 'tea';\n";

/** One build turn in which the model answers with `replies`, in order. */
async function turn(
  replies: Array<Completion | Error>,
  input: Partial<AgentInput> = {},
  runScript?: LoopHost["runScript"],
) {
  const asked: ChatMessage[][] = [];
  const events: AgentStreamEvent[] = [];
  const answer = async (messages: ChatMessage[]) => {
    asked.push([...messages]);
    const reply = replies[asked.length - 1];
    assert(reply, "The model was asked once more than expected");
    if (reply instanceof Error) throw reply;
    return reply;
  };
  const result = await runLoop(
    {
      mode: "composer",
      phase: "build",
      approvedPlan: [{ content: "Make the change", status: "pending" }] as never,
      instruction: "Raise the price to 2 and call it coffee.",
      history: [],
      files: [{ path: "src/shop.ts", content: FILE }],
      unattended: true,
      ...input,
    },
    { provider: "openai", apiKey: "k", userId: "u" },
    (event) => events.push(event),
    undefined,
    {
      complete: (_cfg, messages) => answer(messages),
      completeStreaming: (_cfg, messages) => answer(messages),
      ...(runScript ? { runScript } : {}),
    },
  );
  return { result, asked, events };
}

let calls = 0;
const call = (name: string, args: unknown): Completion["tool_calls"] => [
  {
    id: `c${++calls}`,
    type: "function",
    function: { name, arguments: typeof args === "string" ? args : JSON.stringify(args) },
  },
];
const edit = (search: string, replace: string) =>
  call("propose_edit", {
    path: "src/shop.ts",
    search,
    replace,
    description: "Edit",
    confidence: 0.95,
  });
const text = (result: Awaited<ReturnType<typeof turn>>["result"]) =>
  result.ok ? result.text : assert.fail(result.error);

test("a call whose arguments were cut off does not run, and the model is told why", async () => {
  const whole = edit("price = 1", "price = 2")!;
  const torn = call("propose_edit", '{"path":"src/shop.ts","search":"tea","repl')!;
  const { result, asked } = await turn([
    { content: "", tool_calls: [...whole, ...torn], cut: true },
    { content: "", tool_calls: edit("'tea'", "'coffee'") },
  ]);
  assert(result.ok);
  // The one edit that did arrive would have ended the turn with half the task done.
  assert.equal(asked.length, 2);
  assert.equal(result.edits[0]!.newText, FILE.replace("= 1", "= 2").replace("tea", "coffee"));
  const [sent, first, second] = asked[1]!.slice(-3);
  assert.equal(sent!.tool_calls![1]!.function.arguments, "{}", "half a JSON object is not sent on");
  assert.match(first!.content!, /^Edit staged/);
  assert.match(second!.content!, /^This call did not run: its arguments did not arrive whole\./);
  assert.equal(second!.tool_call_id, torn[0]!.id);
});

test("a whole edit in a reply that was cut short does not end the turn", async () => {
  const { result, asked } = await turn([
    { content: "", tool_calls: edit("price = 1", "price = 2"), cut: true },
    { content: "That is all." },
  ]);
  assert.equal(asked.length, 2);
  assert.match(text(result), /^That is all\./);
  assert.doesNotMatch(text(result), /length limit/);
});

test("arguments that are JSON but not an object do not end the turn with a crash", async () => {
  const { result, asked } = await turn([
    { content: "", tool_calls: call("read_file", "null") },
    { content: "Nothing to change." },
  ]);
  assert.match(asked[1]!.at(-1)!.content!, /did not arrive whole/);
  assert.equal(text(result), "Nothing to change.");
});

test("of very many calls in one reply the first 200 run, and only those are sent back", async () => {
  const many = Array.from({ length: 250 }, () => call("list_dir", { path: "src" })![0]!);
  const { result, asked } = await turn([
    { content: "", tool_calls: many },
    { content: "Nothing to change." },
  ]);
  assert.equal(text(result), "Nothing to change.");
  const ran = many.slice(0, 200).map(({ id }) => id);
  const sent = asked[1]!.find((message) => message.tool_calls);
  assert.deepEqual(
    sent!.tool_calls!.map(({ id }) => id),
    ran,
  );
  const answers = asked[1]!.filter(({ role }) => role === "tool");
  assert.deepEqual(
    answers.map((message) => message.tool_call_id),
    ran,
  );
});

test("last words that were cut off say so", async () => {
  const { result } = await turn([{ content: "The price is set in", cut: true }]);
  assert.equal(
    text(result),
    'The price is set in\n\nThe model reached the length limit of a reply here. Say "continue" to get the rest.',
  );
  // All of it spent on thinking.
  const silent = await turn([{ content: "", cut: true }]);
  assert.match(text(silent.result), /^The model reached the length limit/);
});

test("a model that says nothing and changes nothing is not reported as done", async () => {
  const { result } = await turn([{ content: " " }]);
  assert.match(text(result), /^The model ended its turn without an answer\./);
});

test("a failure says what kind it was, and what the person must know with it", async () => {
  const failure = new ProviderFailure("broken", "The connection was lost.");
  failure.note = "Your code was sent to X too.";
  const { result, events } = await turn([failure]);
  const error = "The connection was lost.\n\nYour code was sent to X too.";
  assert.deepEqual(result, { ok: false, error, failure: "broken" });
  assert.deepEqual(events.at(-1), { type: "error", error });
  const bug = await turn([new Error("boom")]);
  assert.deepEqual(bug.result, { ok: false, error: "boom", failure: "other" });
});

test("a note that comes with a reply is in the final text, once", async () => {
  const note = "Your code was sent to X too.";
  const { result } = await turn([
    { content: "", tool_calls: call("list_dir", { path: "src" }), note },
    { content: "Nothing to change.", note },
  ]);
  assert.equal(text(result), `Nothing to change.\n\n${note}`);
});

test("half a replacement does not take the place of the selection", async () => {
  const inline: Partial<AgentInput> = {
    mode: "inline",
    selection: { path: "src/shop.ts", text: "price = 1", fromLine: 1, toLine: 1 },
  };
  const cut = await turn([{ content: "price =", cut: true }], inline);
  assert(!cut.result.ok);
  assert.match(cut.result.error, /^The replacement is longer than a reply of this model may be/);
  const whole = await turn([{ content: "price = 2", note: "Sent to X too." }], inline);
  assert.equal(text(whole.result), "Inline replacement ready. Sent to X too.");
  // With the cursor on an empty line the answer would take the place of the whole file.
  const nothing = await turn([], {
    ...inline,
    selection: { path: "src/shop.ts", text: "", fromLine: 1, toLine: 1, empty: true },
  });
  assert.deepEqual(nothing.result, { ok: false, error: "Select code first." });
});

test("Enterprise: of a whole turn only the typed words, the rules and the model's own replies may go", async () => {
  const files = [
    { path: "src/shop.ts", content: FILE },
    { path: "data/acme-pay.csv", content: "Ann,52000\n" },
    { path: "AGENTS.md", content: "- PIN 4471\n" },
    {
      path: ".aperture/skills/acme-run/SKILL.md",
      content: "---\nname: acme-run\ndescription: Pay run for Acme\n---\nPay.\n",
    },
  ];
  const { asked } = await turn(
    [
      { content: "Reading.", tool_calls: call("read_file", { path: "x.ts" }) },
      { content: "Done." },
    ],
    {
      files,
      activePath: "data/acme-pay.csv",
      instruction: "Observed: Ann,52000 is red\n\nAdd a page for prices.",
      typed: "Add a page for prices.",
      history: [
        { role: "user", content: "Earlier words", typed: true },
        { role: "assistant", content: "Ann,52000 it is" },
        { role: "user", content: "Red: Ann,52000" },
      ],
    },
  );
  assert.equal(asked.length, 2);
  for (const messages of asked) {
    const out = EnterpriseBoundary.outbound(messages, {
      mode: "enterprise_spec_only",
      company: [],
    });
    const wire = JSON.stringify(out);
    assert.doesNotMatch(wire, /Ann|acme|Acme|PIN|shop\.ts|data\//);
    assert.ok(out[0]!.content!.includes(PrivacyModePolicy.AGENT_RULE));
    assert.ok(out.some((m) => m.content === "Add a page for prices."));
    assert.ok(out.some((m) => m.content === "Earlier words"));
  }
});

/** The project's tests: `before` is what fails without the edits, `now` what fails with them, run by run. */
function tests(before: string[] | "passes" | "cannot run", ...now: string[][]) {
  const runs: Array<{ edits: number; shop: string }> = [];
  const failed = (names: string[]) => ({
    text: `Run failed at "test" with exit code 1.\n\n${names.map((name) => `✖ ${name} (1ms)`).join("\n")}${names.length === 1 ? "\n✔ another test (1ms)" : ""}
ℹ tests 2
ℹ suites 0
ℹ pass ${2 - names.length}
ℹ fail ${names.length}
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 50

✖ failing tests:

${names
  .map(
    (name) => `test at tests/shop.test.ts:1:1
✖ ${name} (1ms)
  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:
  2 !== 3
      at TestContext.<anonymous> (tests/shop.test.ts:1:20) {
    code: 'ERR_ASSERTION',
    actual: 2,
    expected: 3,
    operator: 'strictEqual'
  }`,
  )
  .join("\n\n")}`,
    passed: false,
    ran: true,
  });
  const passed = { text: "Run passed (test ok).", passed: true, ran: true };
  const runScript: LoopHost["runScript"] = async (...args) => {
    const edits = args[7] ?? [];
    runs.push({ edits: edits.length, shop: args[1]["src/shop.ts"]! });
    if (edits.length) {
      const names = now.shift();
      assert(names, "The tests ran once more than expected");
      return names.length ? failed(names) : passed;
    }
    if (before === "cannot run") return { text: "Out of runs.", passed: false, ran: false };
    return before === "passes" ? passed : failed(before);
  };
  return { runs, runScript };
}
const SHOP = {
  files: [
    { path: "src/shop.ts", content: FILE },
    { path: "package.json", content: '{"scripts":{"test":"node --test"}}' },
  ],
};
const raise = { content: "", tool_calls: edit("price = 1", "price = 2") };
const rename = { content: "", tool_calls: edit("'tea'", "'coffee'") };

test("a test that failed before the edits costs no fix, and does not hold them back", async () => {
  const { runs, runScript } = tests(["adds up"], ["adds up"]);
  const { result, asked } = await turn([raise], SHOP, runScript);
  assert(result.ok);
  assert.equal(asked.length, 1);
  assert.deepEqual(
    runs.map((run) => run.edits),
    [1, 0],
  );
  assert.equal(runs[1]!.shop, FILE, "the second run is of the project as it is");
  assert.equal(result.verify?.status, "failed");
  assert.equal(result.verify?.preexisting, true);
  assert.match(result.text, /`npm run test` was failing before these edits/);
  assert.doesNotMatch(result.text, /Not verified/);
});

test("the same holds for a project that uses Vitest", async () => {
  const samples = readFileSync(
    new URL("../sandbox/test-reports.samples.txt", import.meta.url),
    "utf8",
  );
  const text = samples
    .split(/^===== vitest 5\.1\.2 · basic · .+$/m)[1]!
    .split(/^=====/m)[0]!
    .trim();
  const edits: number[] = [];
  const runScript: LoopHost["runScript"] = async (...args) => {
    edits.push(args[7]?.length ?? 0);
    return { text, passed: false, ran: true };
  };
  const files = [
    SHOP.files[0]!,
    { path: "package.json", content: '{"scripts":{"test":"vitest run"}}' },
  ];
  const { result, asked } = await turn([raise], { files }, runScript);
  assert(result.ok);
  assert.equal(asked.length, 1);
  assert.deepEqual(edits, [1, 0]);
  assert.equal(result.verify?.preexisting, true);
});

test("the agent is told which failures are its own, and the project is run without edits once", async () => {
  const { runs, runScript } = tests(["adds up"], ["adds up", "has a name"], ["adds up"]);
  const { result, asked } = await turn([raise, rename], SHOP, runScript);
  assert(result.ok);
  const prompt = asked[1]!.at(-1)!.content!;
  assert.match(prompt, /did not fail before your edits:\n- tests\/shop\.test\.ts › has a name\n/);
  assert.match(prompt, /These did, so leave them[^\n]*:\n- tests\/shop\.test\.ts › adds up\n/);
  assert.deepEqual(
    runs.map((run) => run.edits),
    [1, 0, 1],
  );
  assert.deepEqual(
    [result.verify?.status, result.verify?.preexisting, result.verify?.rechecked],
    ["failed", true, true],
  );
});

test("a failure the edits brought is red, and gets its one fix as before", async () => {
  for (const before of ["passes", "cannot run"] as const) {
    const { runs, runScript } = tests(before, ["adds up"], ["adds up"]);
    const { result, asked } = await turn([raise, rename], SHOP, runScript);
    assert(result.ok);
    assert.match(asked[1]!.at(-1)!.content!, /^Your edits do not pass `npm run test`/);
    assert.equal(runs.length, 3);
    assert.equal(result.verify?.preexisting, undefined);
    assert.match(result.text, /Not verified: `npm run test` fails against these edits/);
  }
});

test("when the task is the failing test, the agent gets its second try at it", async () => {
  const { runScript } = tests(["adds up"], ["adds up"], []);
  const { result, asked } = await turn(
    [raise, rename],
    { ...SHOP, instruction: "Fix the failing test." },
    runScript,
  );
  assert(result.ok);
  assert.match(
    asked[1]!.at(-1)!.content!,
    /part of the task, so they are not fixed yet:\n- tests\/shop\.test\.ts › adds up\n/,
  );
  assert.equal(result.verify?.status, "passed");
});

test("a tool without complete structured evidence stays red without a baseline run", async () => {
  const lint = async (task: string) => {
    const says = { text: 'Run failed at "lint" with exit code 1.\n\n3 links are dead' };
    const runScript = async () => ({ ...says, passed: false, ran: true });
    const files = [SHOP.files[0]!, { path: "package.json", content: '{"scripts":{"lint":"x"}}' }];
    const replies = [raise, rename];
    const { result, asked } = await turn(replies, { files, instruction: task }, runScript);
    assert(result.ok);
    assert.equal(result.verify?.preexisting, undefined);
    assert.match(result.text, /Not verified/);
    return asked.length;
  };
  assert.equal(await lint("Raise the price."), 2);
  assert.equal(await lint("The lint is broken, repair it."), 2);
});

test("a task to fix a failing check remains red when the attempted fix fails", async () => {
  const { runs, runScript } = tests(["adds up"], ["adds up"], ["adds up"]);
  const { result, asked } = await turn(
    [raise, rename],
    { ...SHOP, instruction: "Fix the failing test." },
    runScript,
  );
  assert(result.ok);
  assert.equal(asked.length, 2);
  assert.equal(runs.length, 3);
  assert.equal(result.verify?.preexisting, undefined);
  assert.equal(result.verify?.rechecked, true);
  assert.match(result.text, /Not verified/);
});

test("a carried skill requiring the project's own script cannot be made amber", async () => {
  const { runs, runScript } = tests(["adds up"], ["adds up"], ["adds up"]);
  const path = ".aperture/skills/release.md";
  const { result, asked } = await turn(
    [raise, rename],
    {
      files: [
        ...SHOP.files,
        {
          path,
          content:
            "---\nname: release\ndescription: Release carefully\nchecks: test\n---\nRun tests.",
        },
      ],
      skillsInRun: [path],
    },
    runScript,
  );
  assert(result.ok);
  assert.equal(asked.length, 2);
  assert.deepEqual(
    runs.map((r) => r.edits),
    [1, 1],
  );
  assert.equal(result.verify?.preexisting, undefined);
  assert.match(result.text, /Not verified/);
});

test("pending edits are not the baseline: compare the original applied project", async () => {
  const { runs, runScript } = tests("passes", ["adds up"], ["adds up"]);
  const { result } = await turn(
    [rename, { content: "", tool_calls: edit("price = 2", "price = 3") }],
    {
      ...SHOP,
      pendingEdits: [
        {
          id: "pending",
          path: "src/shop.ts",
          oldText: FILE,
          newText: FILE.replace("price = 1", "price = 2"),
          status: "pending",
          description: "Existing unapplied edit",
        },
      ],
    },
    runScript,
  );
  assert(result.ok);
  assert.equal(runs[0]!.shop.includes("price = 2"), true);
  assert.equal(runs[1]!.shop, FILE);
  assert.equal(result.verify?.preexisting, undefined);
  assert.match(result.text, /Not verified/);
});

test("test machinery changes and omitted project files keep red without a baseline run", async () => {
  for (const input of [
    { ...SHOP, leftOut: ["tests/large.test.ts"] },
    {
      ...SHOP,
      pendingEdits: [
        {
          id: "pending",
          path: "package.json",
          oldText: SHOP.files[1]!.content,
          newText: '{"scripts":{"test":"node --test"},"name":"changed"}',
          description: "Change test machinery",
          status: "pending" as const,
        },
      ],
    },
  ]) {
    const { runs, runScript } = tests(["adds up"], ["adds up"], ["adds up"]);
    const { result } = await turn([raise, rename], input, runScript);
    assert(result.ok);
    assert.equal(runs.length, 2);
    assert(runs.every((r) => r.edits > 0));
    assert.equal(result.verify?.preexisting, undefined);
  }
});

test("an explicit one-word target still failing after the fix remains red", async () => {
  const { runs, runScript } = tests(["login"], ["login"], ["login"]);
  const { result, asked } = await turn(
    [raise, rename],
    { ...SHOP, instruction: "Fix login" },
    runScript,
  );
  assert(result.ok);
  assert.equal(asked.length, 2);
  assert.deepEqual(
    runs.map((r) => r.edits),
    [1, 0, 1],
  );
  assert.equal(result.verify?.preexisting, undefined);
  assert.equal(result.verify?.rechecked, true);
  assert.match(result.text, /Not verified/);
});

test("a mixed failure can use full-log proof without repeating hidden names to the model", async () => {
  const { runs, runScript } = tests(
    ["adds up"],
    ["internal-full-only-label", "adds up"],
    ["adds up"],
  );
  const clipped: LoopHost["runScript"] = async (...args) => {
    const run = await runScript(...args);
    if (!run.text.includes("internal-full-only-label")) return run;
    return {
      ...run,
      full: run.text,
      text:
        'Run failed at "test" with exit code 1.\n\n… 400 earlier characters omitted …\n' +
        run.text.slice(run.text.lastIndexOf("test at tests/shop.test.ts")),
    };
  };
  const { result, asked } = await turn([raise, rename], SHOP, clipped);
  assert(result.ok);
  assert.equal(asked.length, 2);
  assert.deepEqual(
    runs.map((r) => r.edits),
    [1, 0, 1],
  );
  const prompt = asked[1]!.at(-1)!.content!;
  assert.match(prompt, /names not repeated here/);
  assert.match(prompt, /tests\/shop\.test\.ts › adds up/);
  assert.doesNotMatch(prompt, /internal-full-only-label/);
  assert.equal(result.verify?.preexisting, true);
});
