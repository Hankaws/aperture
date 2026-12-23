import assert from "node:assert/strict";
import test from "node:test";
import {
  formatObservations,
  formatSpot,
  formatUserMove,
  lessonAfterKeep,
  lessonEditForFailure,
  lessonLine,
  lessonsForPrompt,
  rememberRefusal,
  refusalLine,
  keptLine,
  removeLesson,
  ruleFromFailure,
  ruleFromUser,
  ruleId,
  standingForPrompt,
  upsertLesson,
  upsertStanding,
} from "./lessons.ts";

test("formatUserMove names the cursor, a hand edit, a dismissed note and a tool's request", () => {
  const text = formatUserMove({
    path: "src/list.ts",
    line: 12,
    lineText: "const n = items.length;",
    typed: ["src/list.ts"],
    dismissed: ["Do not repeat this. The user did not keep src/list.ts: review note: off by one."],
    tools: ["allowed 1", "allowed 2", "allowed 3", "allowed 4", "cancelled 5. Nothing was sent."],
  });
  assert.match(text, /cursor at src\/list.ts:12/);
  assert.match(text, /typed over the staged diff in src\/list.ts/);
  assert.match(text, /dismissed: Do not repeat this/);
  assert.match(
    text,
    /\n- allowed 2\n- allowed 3\n- allowed 4\n- cancelled 5\. Nothing was sent\.$/,
  );
  assert.doesNotMatch(text, /allowed 1/);
  assert.equal(formatUserMove({}), "");
});

test("a lesson replaces the earlier one for the same turn and stays readable", () => {
  const first = upsertLesson("", "m1", "down", "Run the tests before you call a fix done.");
  const next = upsertLesson(first, "m1", "up", "Keep this approach.");
  assert.equal(lessonsForPrompt(next), "- Keep this approach.");
  assert.equal(lessonsForPrompt(removeLesson(next, "m1")), "");
});

test("only the latest lessons are kept", () => {
  let text = "";
  for (let i = 0; i < 14; i++) text = upsertLesson(text, `m${i}`, "down", `Lesson ${i}`);
  const lines = lessonsForPrompt(text).split("\n");
  assert.equal(lines.length, 12);
  assert.equal(lines[0], "- Lesson 2");
  assert.equal(lines[11], "- Lesson 13");
});

test("keeping an edit while a check is red stages one lesson, and not a second", () => {
  const first = lessonAfterKeep("", "src/a.ts: cannot find name missing", "lesson_keep_m", {
    keepingLessons: false,
    alreadyPending: false,
  });
  assert.match(first?.newText ?? "", /Match the declared type before you stage/);
  assert.equal(
    lessonAfterKeep(first?.newText ?? "", "src/a.ts: cannot find name missing", "lesson_keep_m2", {
      keepingLessons: false,
      alreadyPending: false,
    }),
    null,
  );
  assert.equal(
    lessonAfterKeep("", "src/a.ts: cannot find name missing", "lesson_keep_m", {
      keepingLessons: true,
      alreadyPending: false,
    }),
    null,
  );
  assert.equal(
    lessonAfterKeep("", "src/a.ts: cannot find name missing", "lesson_keep_m", {
      keepingLessons: false,
      alreadyPending: true,
    }),
    null,
  );
});

test("a failed check becomes one staged lesson, and the same failure is not added twice", () => {
  const edit = lessonEditForFailure("", "Types failed in src/a.ts", "lesson_1");
  assert.ok(edit);
  assert.equal(edit?.path, ".aperture/lessons.md");
  assert.match(edit?.newText ?? "", /Match the declared type before you stage/);
  assert.match(edit?.newText ?? "", /Last time: Types failed in src\/a\.ts/);
  assert.equal(
    lessonEditForFailure(edit?.newText ?? "", "Types failed in src/a.ts", "lesson_2"),
    null,
  );
  const other = lessonEditForFailure(edit?.newText ?? "", "Types failed in src/b.ts", "lesson_3");
  assert.match(other?.newText ?? "", /Last time: Types failed in src\/b\.ts/);
  assert.equal(lessonEditForFailure("", "   ", "lesson_4"), null);
  assert.match(lessonLine("npm run test fails") ?? "", /Last time: npm run test fails/);
});

test("a miss and a failed check are observations, a worked lesson is not", () => {
  const lessons = upsertLesson("", "m1", "down", "Run the tests before you call a fix done.");
  const text = formatObservations(
    [
      { id: "m1", role: "assistant", lesson: "down" },
      {
        id: "m2",
        role: "assistant",
        lesson: "up",
        verify: { status: "failed", detail: "Types failed in src/a.ts" },
      },
      { id: "m3", role: "user", lesson: "down" },
    ],
    lessons,
  );
  assert.match(text, /missed: Run the tests/);
  assert.match(text, /checks failed: Types failed in src\/a.ts/);
  assert.doesNotMatch(text, /worked/);
  assert.equal(formatObservations([{ id: "m1", role: "assistant", lesson: "up" }], ""), "");
});

test("a failure already staged as a lesson is not sent again", () => {
  const staged = lessonEditForFailure("", "Types failed in src/a.ts", "lesson_1");
  const text = formatObservations(
    [
      {
        id: "m2",
        role: "assistant",
        verify: { status: "failed", detail: "Types failed in src/a.ts" },
      },
    ],
    "",
    [staged?.newText ?? ""],
  );
  assert.equal(text, "");
  const fresh = formatObservations(
    [
      {
        id: "m2",
        role: "assistant",
        verify: { status: "failed", detail: "Imports failed in src/b.ts" },
      },
    ],
    "",
    [staged?.newText ?? ""],
  );
  assert.match(fresh, /Imports failed in src\/b.ts/);
});

test("a failure becomes a rule, and a rule for every project stays out of the repo file", () => {
  assert.equal(
    ruleFromFailure("npm run test fails in the browser: expected 1"),
    "Run the tests and fix a new failure before you call it done.",
  );
  assert.equal(
    ruleFromFailure("The staged page renders blank."),
    "Do not stage a page that renders blank or fails to load.",
  );
  const rules = upsertStanding([], "m1", "Do not invent a palette.");
  assert.equal(standingForPrompt(rules), "- Do not invent a palette.");
  assert.equal(upsertStanding(rules, "m2", "Do not invent a palette.").length, 1);
  assert.equal(upsertStanding(rules, "m1", "no").length, 1);
});

test("a stated rule is kept, and a task is not", () => {
  assert.equal(
    ruleFromUser("Remember: keep money in integer cents"),
    "keep money in integer cents",
  );
  assert.equal(ruleFromUser("Don't use floats for money"), "Don't use floats for money");
  assert.equal(ruleFromUser("Add a logout button"), null);
  assert.equal(ruleFromUser("x"), null);
  assert.equal(ruleId("Don't use floats for money"), ruleId("don't use floats for money"));
});

test("a skipped diff is remembered once, and the next run is told where the user is", () => {
  const line = refusalLine("src/list.ts", "Fix the off-by-one in listTasks");
  assert.match(line, /did not keep src\/list.ts: Fix the off-by-one/);
  const once = rememberRefusal([], line);
  assert.equal(rememberRefusal(once, line).length, 1);
  assert.equal(refusalLine("src/list.ts", "no"), "");
  const kept = keptLine("src/list.ts", "Fix the off-by-one in listTasks");
  assert.match(kept, /kept src\/list.ts: Fix the off-by-one/);
  assert.equal(keptLine("src/list.ts", "no"), "");
  const spot = formatSpot({
    file: "src/list.ts",
    line: 12,
    check: "Tests: expected 2",
    element: "button.primary",
  });
  assert.match(spot, /file: src\/list.ts/);
  assert.match(spot, /line: 12/);
  assert.match(spot, /last check: Tests: expected 2/);
  assert.match(spot, /last element: button.primary/);
  assert.equal(formatSpot({ file: null, line: null, check: null, element: null }), "");
});
