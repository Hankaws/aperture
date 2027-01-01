import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { FIXTURES } from "../cases.ts";
import { corpusManifest } from "./corpus.ts";
import { AGENT_TASKS, type AgentTask } from "./tasks.ts";

test("the offline agent corpus matches the separately reviewed manifest", () => {
  const saved: unknown = JSON.parse(readFileSync(new URL("corpus.json", import.meta.url), "utf8"));
  const current = corpusManifest(AGENT_TASKS, FIXTURES);
  // Do not put fixture or held-out text into an assertion failure.
  assert.ok(
    isDeepStrictEqual(saved, current),
    "Agent corpus drifted. Inspect the corpus diff and run scripts/agent-corpus-report.ts to review its hashes.",
  );
});

function sample() {
  const fixtures = {
    "harbor-api": { "b.ts": "source B", "a.ts": "source A", "old/a.ts": "", "old/b.ts": "" },
    "notes-cli": { "src/notes.js": "unrelated fixture" },
  };
  const task: AgentTask = {
    id: "sample",
    fixture: "harbor-api",
    ask: "Exact instruction — café",
    accept: { "tests/b.test.ts": "held-out B", "tests/a.test.ts": "held-out A" },
    removed: ["old/a.ts", "old/b.ts"],
    solution: {
      edits: [
        { path: "a.ts", search: "source A", replace: "correct A" },
        { path: "b.ts", search: "source B", replace: "correct B" },
      ],
      remove: ["old/a.ts", "old/b.ts"],
    },
    wrong: [
      { path: "a.ts", search: "source A", replace: "wrong A" },
      { path: "b.ts", search: "source B", replace: "wrong B" },
    ],
  };
  return { fixtures, task };
}

type Sample = ReturnType<typeof sample>;
const reverseMap = <T>(map: Record<string, T>) => Object.fromEntries(Object.entries(map).reverse());

test("map insertion order does not change the hash; all meaningful arrays retain their order", () => {
  const { task, fixtures } = sample();
  const stable = corpusManifest([task], fixtures);
  assert.deepEqual(
    corpusManifest(
      [{ ...task, accept: reverseMap(task.accept) }],
      reverseMap({
        "harbor-api": reverseMap(fixtures["harbor-api"]),
        "notes-cli": reverseMap(fixtures["notes-cli"]),
      }),
    ),
    stable,
  );
  const other = { ...task, id: "another" };
  assert.notEqual(
    corpusManifest([task, other], fixtures).sha256,
    corpusManifest([other, task], fixtures).sha256,
  );
  assert.notEqual(corpusManifest([task, other], fixtures).sha256, stable.sha256);
  assert.notEqual(corpusManifest([other], fixtures).sha256, stable.sha256);
});

test("each task input independently changes its digest and the aggregate", () => {
  const original = sample();
  const expected = corpusManifest([original.task], original.fixtures);
  const mutations: Array<[string, (value: Sample) => void]> = [
    [
      "id",
      ({ task }) => {
        task.id = "different";
      },
    ],
    [
      "fixture source",
      ({ fixtures }) => {
        fixtures["harbor-api"]["a.ts"] += "\n";
      },
    ],
    [
      "fixture path",
      ({ fixtures }) => {
        const files: Record<string, string> = fixtures["harbor-api"];
        files["renamed.ts"] = files["a.ts"]!;
        delete files["a.ts"];
      },
    ],
    [
      "fixture identity",
      ({ task }) => {
        task.fixture = "notes-cli";
      },
    ],
    [
      "ask exact text",
      ({ task }) => {
        task.ask = task.ask.replace("é", "e\u0301");
      },
    ],
    [
      "accept exact text",
      ({ task }) => {
        task.accept["tests/a.test.ts"] += "\r\n";
      },
    ],
    [
      "accept path",
      ({ task }) => {
        task.accept["tests/c.test.ts"] = task.accept["tests/a.test.ts"]!;
        delete task.accept["tests/a.test.ts"];
      },
    ],
    [
      "required removal",
      ({ task }) => {
        task.removed!.pop();
      },
    ],
    [
      "required removal order",
      ({ task }) => {
        task.removed!.reverse();
      },
    ],
    [
      "good path",
      ({ task }) => {
        task.solution.edits[0]!.path = "c.ts";
      },
    ],
    [
      "good search",
      ({ task }) => {
        task.solution.edits[0]!.search += " ";
      },
    ],
    [
      "good replacement",
      ({ task }) => {
        task.solution.edits[0]!.replace += "\n";
      },
    ],
    [
      "good edit order",
      ({ task }) => {
        task.solution.edits.reverse();
      },
    ],
    [
      "answer removal",
      ({ task }) => {
        task.solution.remove!.pop();
      },
    ],
    [
      "answer removal order",
      ({ task }) => {
        task.solution.remove!.reverse();
      },
    ],
    [
      "wrong path",
      ({ task }) => {
        task.wrong[0]!.path = "c.ts";
      },
    ],
    [
      "wrong search",
      ({ task }) => {
        task.wrong[0]!.search += " ";
      },
    ],
    [
      "wrong replacement",
      ({ task }) => {
        task.wrong[0]!.replace += " ";
      },
    ],
    [
      "wrong edit order",
      ({ task }) => {
        task.wrong.reverse();
      },
    ],
  ];
  for (const [name, mutate] of mutations) {
    const value = sample();
    mutate(value);
    const actual = corpusManifest([value.task], value.fixtures);
    assert.notEqual(actual.tasks[0]!.sha256, expected.tasks[0]!.sha256, name);
    assert.notEqual(actual.sha256, expected.sha256, name);
  }
  const { task, fixtures } = sample();
  const absent = { ...task, removed: undefined, solution: { edits: task.solution.edits } };
  const empty = { ...absent, removed: [], solution: { ...absent.solution, remove: [] } };
  assert.notEqual(
    corpusManifest([absent], fixtures).sha256,
    corpusManifest([empty], fixtures).sha256,
  );
});

test("an unrelated fixture changes the aggregate but not the identity of another task", () => {
  const { task, fixtures } = sample();
  const expected = corpusManifest([task], fixtures);
  fixtures["notes-cli"]["src/notes.js"] += "\n";
  const actual = corpusManifest([task], fixtures);
  assert.equal(actual.tasks[0]!.sha256, expected.tasks[0]!.sha256);
  assert.notEqual(actual.sha256, expected.sha256);
});

test("identity and held-out path errors fail closed without printing content", () => {
  const { task, fixtures } = sample();
  assert.throws(() => corpusManifest([task, task], fixtures), /unique/);
  assert.throws(() => corpusManifest([{ ...task, id: "" }], fixtures), /nonempty/);
  assert.throws(() => corpusManifest([task], {}), /tasks and fixtures/);
  assert.throws(() => corpusManifest([task], { ...fixtures, "bad id": {} }), /fixture IDs/);
  assert.throws(
    () => corpusManifest([task], { "notes-cli": fixtures["notes-cli"] }),
    /unknown fixture/,
  );
  assert.throws(() => corpusManifest([{ ...task, accept: {} }], fixtures), /Held-out files/);
  for (const path of ["a.ts", "old/a.ts", "a.ts/child", "tests/a.test.ts/nested"]) {
    assert.throws(
      () =>
        corpusManifest(
          [{ ...task, accept: { ...task.accept, [path]: "must not print" } }],
          fixtures,
        ),
      /collision|collide/,
    );
  }
  assert.throws(
    () =>
      corpusManifest([{ ...task, accept: { "../escape.test.ts": "must not print" } }], fixtures),
    /canonical relative/,
  );
  const futurePath = {
    ...task,
    solution: {
      ...task.solution,
      edits: [...task.solution.edits, { path: "tests/future.ts", search: "", replace: "answer" }],
    },
  };
  assert.throws(
    () => corpusManifest([{ ...futurePath, accept: { "tests/future.ts": "held-out" } }], fixtures),
    /collide/,
  );
});

test("the report exposes hashes and public IDs only, not task or grader text", () => {
  const { task, fixtures } = sample();
  const report = corpusManifest([task], fixtures);
  const json = JSON.stringify(report);
  for (const text of [
    task.ask,
    "source A",
    "held-out B",
    "correct B",
    "wrong A",
    "unrelated fixture",
  ])
    assert.equal(json.includes(text), false);
  assert.match(report.sha256, /^[0-9a-f]{64}$/);
  assert.ok(report.tasks.every(({ sha256 }) => /^[0-9a-f]{64}$/.test(sha256)));
  assert.ok(report.fixtures.every(({ sha256 }) => /^[0-9a-f]{64}$/.test(sha256)));
});
