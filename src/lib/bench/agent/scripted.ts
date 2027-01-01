/**
 * A model that follows a script, so the benchmark is free and gives the same answer
 * every time. It says nothing about how good a real model is. What it measures is the
 * loop around the model: each script stumbles the way models do, and carries on only
 * when the loop said what it needed to hear (`when`). If the loop stops saying it, the
 * script gives up, the task is not finished, and the benchmark notices.
 */
import type { Completion } from "../../agent/complete.server.ts";
import type { Model } from "../../../../packages/aperture-bot/src/model.ts";
import type { BenchEdit } from "../cases.ts";
import { AGENT_TASKS, type AgentTask } from "./tasks.ts";

type Call = { name: string; args: Record<string, unknown> };
type Step = {
  /** What the loop must have said since the last step. */
  when?: RegExp;
  say?: string;
  calls?: Call[];
};
type Script = { plan: Step[]; build: Step[] };

const read = (path: string): Call => ({ name: "read_file", args: { path } });
const search = (query: string): Call => ({ name: "semantic_search", args: { query } });
const plan: Call = {
  name: "set_plan",
  args: {
    entries: ["Read the code", "Make the change", "Run the tests"].map((content) => ({ content })),
  },
};
const edit = (change: BenchEdit, confidence = 0.95): Call => ({
  name: "propose_edit",
  args: { ...change, description: "The change", confidence },
});
const edits = (changes: BenchEdit[]) => changes.map((change) => edit(change));

const task = (id: string): AgentTask => AGENT_TASKS.find((item) => item.id === id)!;
const known = (id: string) => edits(task(id).solution.edits);
/** Reads, plans, then stages the known answer in one go. */
const straight = (id: string, ...paths: string[]): Script => ({
  plan: [{ calls: paths.map(read) }, { calls: [plan] }],
  build: [{ calls: known(id) }],
});

const CLEAR = task("clear-cart").solution.edits;
const COUNT = task("count-tags").solution.edits[0]!;
const EXPORTS = "module.exports = { readNotes, withTags, tagCounts };";

const SCRIPTS: Record<string, Script> = {
  "fix-pagination": straight("fix-pagination", "src/store.ts"),
  // Remembers the line wrongly, and needs to be told that nothing matched.
  "missing-task-404": {
    plan: [{ calls: [search("get a task by id"), read("src/routes/tasks.ts")] }, { calls: [plan] }],
    build: [
      {
        calls: [
          edit({
            path: "src/routes/tasks.ts",
            search: "    const found = getTask(id);",
            replace: "    const found = getTask(id);\n    if (!found) throw new HttpError(404);",
          }),
        ],
      },
      { when: /not found|no match|does not/i, calls: [read("src/routes/tasks.ts")] },
      { when: /getTask\(id\)/, calls: known("missing-task-404") },
    ],
  },
  // A wrong first try that only the project's tests can see.
  "title-length": {
    plan: [{ calls: [read("src/lib/validate.ts")] }, { calls: [plan] }],
    build: [
      { calls: edits(task("title-length").wrong) },
      {
        when: /do not pass `npm run test`[\s\S]*80 characters/,
        calls: [
          edit({
            path: "src/lib/validate.ts",
            search: "  return value.trim().slice(0, 80);",
            replace: task("title-length").solution.edits[0]!.replace,
          }),
        ],
      },
    ],
  },
  // Three edits over two files in one response.
  "delete-route": straight("delete-route", "src/store.ts", "src/routes/tasks.ts"),
  // Forgets the plan and has to be asked for one.
  "new-helper": {
    plan: [{ say: "I will add the helper." }, { when: /call set_plan/, calls: [plan] }],
    build: [{ calls: known("new-helper") }],
  },
  // Reads the same file again and again until it is told to move on.
  "optional-argument": {
    plan: [
      { calls: [read("src/slug.ts")] },
      { calls: [read("src/slug.ts")] },
      { when: /already|same/i, calls: [plan] },
    ],
    build: [{ calls: known("optional-argument") }],
  },
  // Leaves the file broken, and needs to be told in the same turn.
  "clear-cart": {
    plan: [{ calls: [read("src/cart.ts")] }, { calls: [plan] }],
    build: [
      { calls: edits([CLEAR[0]!, { ...CLEAR[1]!, replace: `${CLEAR[1]!.replace}\n    }}` }]) },
      {
        when: /pars|syntax|bracket|brace|expected/i,
        calls: [
          edit({
            path: "src/cart.ts",
            search: "      return emptyCart;\n    }}",
            replace: "      return emptyCart;",
          }),
        ],
      },
    ],
  },
  // The compiler's rename.
  "rename-function": {
    plan: [
      {
        calls: [{ name: "find_references", args: { path: "src/format.ts", name: "formatPrice" } }],
      },
      { when: /PriceTag\.tsx/, calls: [plan] },
    ],
    build: [
      {
        calls: [
          {
            name: "rename_symbol",
            args: {
              path: "src/format.ts",
              name: "formatPrice",
              newName: "formatMoney",
              confidence: 0.95,
            },
          },
        ],
      },
    ],
  },
  "move-file": {
    plan: [{ calls: [{ name: "list_dir", args: { prefix: "src" } }] }, { calls: [plan] }],
    build: [
      {
        calls: [
          {
            name: "move_file",
            args: { from: "src/format.ts", to: "src/money/format.ts", confidence: 0.95 },
          },
        ],
      },
    ],
  },
  // Runs the tests itself before it changes anything.
  "dedupe-tags": {
    plan: [
      { calls: [{ name: "grep", args: { pattern: "tags.push" } }] },
      { when: /src\/parse\.js/, calls: [plan] },
    ],
    build: [
      { calls: [{ name: "run_script", args: { script: "test" } }] },
      { when: /passed/, calls: known("dedupe-tags") },
    ],
  },
  // Two edits in one response: the function goes in, and the line that exports it matches nothing.
  "count-tags": {
    plan: [{ calls: ["src/notes.js", "src/parse.js"].map(read) }, { calls: [plan] }],
    build: [
      {
        calls: edits([
          { ...COUNT, replace: COUNT.replace.replace(EXPORTS, COUNT.search) },
          { ...COUNT, search: "exports.withTags = withTags;", replace: EXPORTS },
        ]),
      },
      {
        when: /Edit rejected: search string not found/,
        calls: edits([{ ...COUNT, replace: EXPORTS }]),
      },
    ],
  },
  // Drops the function but forgets its test, which then fails.
  "remove-legacy": {
    plan: [{ calls: [read("src/parse.js")] }, { calls: [plan] }],
    build: [
      { calls: known("remove-legacy").slice(0, 1) },
      {
        when: /do not pass `npm run test`[\s\S]*parseLegacy/,
        calls: known("remove-legacy").slice(1),
      },
    ],
  },
};

/**
 * Four characters a token, the estimate the project budgets use too. What Enterprise may send of
 * a message (`spec`) is Aperture's own note: no provider gets it, so it is not counted.
 */
const tokens = (value: unknown) =>
  Math.ceil(JSON.stringify(value, (key, item) => (key === "spec" ? undefined : item)).length / 4);

/** The scripted model for one attempt at one task. */
export function scriptedModel(id: string): Model {
  const script = SCRIPTS[id];
  if (!script) throw new Error(`No script for ${id}.`);
  return scriptedSteps(script);
}

/** Reuse the deterministic scripted transport (not a provider) for a separate suite. */
export function scriptedSteps(script: Script): Model {
  const at = { plan: 0, build: 0 };
  return async (_cfg, messages, _useTools, _signal, tools) => {
    const phase = tools?.some((tool) => tool.function.name === "propose_edit") ? "build" : "plan";
    const heard = messages
      .slice(messages.map((message) => message.role).lastIndexOf("assistant") + 1)
      .map((message) => message.content ?? "")
      .join("\n");
    const step = script[phase][at[phase]];
    const goOn = step && (!step.when || step.when.test(heard));
    at[phase] = goOn ? at[phase] + 1 : Infinity;
    const reply: Completion = { content: goOn ? (step.say ?? "") : "Done." };
    if (goOn && step.calls)
      reply.tool_calls = step.calls.map((call, i) => ({
        id: `${phase}_${at[phase]}_${i}`,
        type: "function",
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      }));
    return { ...reply, usage: { input: tokens([messages, tools]), output: tokens(reply) } };
  };
}
