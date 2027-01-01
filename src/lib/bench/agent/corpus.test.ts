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

const shapeErrors = new Set([
  "The evaluation corpus needs plain data objects.",
  "The evaluation corpus needs plain data fields.",
  "The evaluation corpus needs dense arrays.",
  "The evaluation corpus needs text strings.",
  "The evaluation corpus needs canonical relative file paths.",
  "The evaluation corpus must include tasks and fixtures.",
  "Evaluation task IDs must be unique, nonempty kebab-case names.",
  "Evaluation fixture IDs must be nonempty kebab-case names.",
  "An evaluation task references an unknown fixture.",
  "Held-out files must be nonempty and not collide with project or answer paths.",
]);
const isShapeError = (error: unknown) => error instanceof Error && shapeErrors.has(error.message);

test("malformed required fields and map text are refused rather than coerced or omitted", () => {
  const { task, fixtures } = sample();
  type Inputs = Parameters<typeof corpusManifest>;
  const rejected = (tasks: unknown, maps: unknown, label: string) =>
    assert.throws(() => corpusManifest(tasks as Inputs[0], maps as Inputs[1]), isShapeError, label);
  const sparse = new Array<unknown>(1);
  for (const tasks of [undefined, null, {}, "", sparse, [undefined], [null], [1]]) {
    rejected(tasks, fixtures, "malformed task array or task");
  }
  for (const maps of [undefined, null, [], 1, new Map()]) {
    rejected([task], maps, "malformed fixture map");
  }
  for (const value of [undefined, null, [], 1, new Map()]) {
    rejected([task], { ...fixtures, "harbor-api": value }, "malformed fixture files");
  }
  for (const key of ["id", "fixture", "ask", "accept", "solution", "wrong"] as const) {
    const missing: Record<string, unknown> = { ...task };
    delete missing[key];
    rejected([missing], fixtures, `missing ${key}`);
    for (const value of [undefined, null, 1, true, {}, Object("sample")]) {
      rejected([{ ...task, [key]: value }], fixtures, `malformed ${key}`);
    }
  }
  for (const value of [undefined, null, 0, false, {}, []]) {
    rejected(
      [task],
      { ...fixtures, "harbor-api": { ...fixtures["harbor-api"], "a.ts": value } },
      "malformed fixture text",
    );
    rejected(
      [{ ...task, accept: { ...task.accept, "tests/a.test.ts": value } }],
      fixtures,
      "malformed held-out text",
    );
  }
  rejected([{ ...task, accept: [] }], fixtures, "array instead of held-out map");
});

test("edit and removal arrays reject holes, missing fields and non-string values", () => {
  const { task, fixtures } = sample();
  type Inputs = Parameters<typeof corpusManifest>;
  const rejected = (value: unknown, label: string) =>
    assert.throws(() => corpusManifest([value] as Inputs[0], fixtures), isShapeError, label);
  const sparse = new Array<unknown>(1);
  const edit = task.solution.edits[0]!;
  const malformedEdits: unknown[] = [
    undefined,
    null,
    false,
    {},
    "not an array",
    sparse,
    [undefined],
    [null],
    [0],
    [{}],
  ];
  for (const key of ["path", "search", "replace"] as const) {
    const missing: Record<string, unknown> = { ...edit };
    delete missing[key];
    malformedEdits.push([missing]);
    for (const invalid of [undefined, null, 0, true, {}, []])
      malformedEdits.push([{ ...edit, [key]: invalid }]);
  }
  for (const edits of malformedEdits) {
    rejected({ ...task, solution: { ...task.solution, edits } }, "malformed solution edits");
    rejected({ ...task, wrong: edits }, "malformed wrong edits");
  }
  for (const paths of [
    null,
    false,
    {},
    "not an array",
    sparse,
    [undefined],
    [null],
    [0],
    [true],
    [{}],
    ["../escape"],
  ]) {
    rejected({ ...task, removed: paths }, "malformed required removals");
    rejected(
      { ...task, solution: { ...task.solution, remove: paths } },
      "malformed answer removals",
    );
  }
  const absent: AgentTask = { ...task, solution: { edits: task.solution.edits } };
  delete absent.removed;
  const explicitlyAbsent = {
    ...absent,
    removed: undefined,
    solution: { ...absent.solution, remove: undefined },
  };
  assert.deepEqual(
    corpusManifest([explicitlyAbsent], fixtures),
    corpusManifest([absent], fixtures),
  );
  // Empty strings are legitimate text, and empty arrays are different from absent optional arrays.
  const valid: AgentTask = {
    ...task,
    ask: "",
    accept: { "tests/empty.test.ts": "" },
    removed: [],
    solution: { edits: [{ path: "a.ts", search: "", replace: "" }], remove: [] },
    wrong: [],
  };
  assert.doesNotThrow(() => corpusManifest([valid], fixtures));
});

test("accessors in required data and arrays are refused without evaluating them", () => {
  const { task, fixtures } = sample();
  let reads = 0;
  const read = () => {
    reads++;
    throw new Error("must not evaluate or print this");
  };
  const withAccessor = { ...task };
  Object.defineProperty(withAccessor, "ask", { get: read, enumerable: true });
  assert.throws(() => corpusManifest([withAccessor], fixtures), /plain data fields/);
  const file = { ...task.accept };
  Object.defineProperty(file, "tests/a.test.ts", { get: read, enumerable: true });
  assert.throws(() => corpusManifest([{ ...task, accept: file }], fixtures), /plain data fields/);
  const edits = [...task.solution.edits];
  Object.defineProperty(edits, "0", { get: read, enumerable: true });
  assert.throws(
    () => corpusManifest([{ ...task, solution: { ...task.solution, edits } }], fixtures),
    /dense arrays/,
  );
  assert.equal(reads, 0);
});
