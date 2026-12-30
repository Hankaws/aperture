import assert from "node:assert/strict";
import test from "node:test";
import {
  appliesAlone,
  copiesToKeep,
  copyForFollowUp,
  copyLabel,
  copyName,
  dropNote,
  keepSet,
  newLabel,
  pendingForRun,
  runNames,
  shouldForkRun,
  type RunCopy,
  workOnCopy,
} from "./copies.ts";
import { LESSONS_PATH } from "./lessons.ts";
import type { ChatMessage, ProposedEdit } from "./types.ts";

function edit(id: string, copyId?: string): ProposedEdit {
  return {
    id,
    path: `${id}.ts`,
    oldText: "",
    newText: id,
    description: id,
    status: "pending",
    copyId,
  };
}

test("a new run forks only when another run is still pending", () => {
  assert.equal(shouldForkRun(0, false), false);
  assert.equal(shouldForkRun(2, false), true);
  assert.equal(shouldForkRun(2, true), false);
});

test("a forked run does not see the other run's edits", () => {
  const edits = [edit("a", "cp_a"), edit("b", "cp_b")];
  assert.deepEqual(
    pendingForRun(edits, "cp_b", "cp_a").map((row) => row.id),
    ["b"],
  );
  assert.deepEqual(
    pendingForRun(edits, undefined, "cp_a").map((row) => row.id),
    ["a"],
  );
});

test("a follow-up stays on the copy of the edits it was sent, else on the one on screen", () => {
  const edits = [edit("a", "cp_a"), edit("b", "cp_b")];
  assert.equal(copyForFollowUp([edits[0]!], edits, "cp_b"), "cp_a");
  assert.equal(copyForFollowUp(undefined, edits, "cp_a"), "cp_a");
  assert.equal(copyForFollowUp([], edits, "cp_a"), "cp_a");
  // The copy on screen was decided since: the newest one that waits is shown.
  assert.equal(copyForFollowUp(undefined, edits, "cp_gone"), "cp_b");
  assert.equal(copyForFollowUp(undefined, [edit("only")], "cp_gone"), undefined);
  assert.equal(copyForFollowUp(undefined, [], "cp_a"), undefined);
});

type Files = Record<string, string | null>;
const asFiles = (files: Files) =>
  Object.fromEntries(
    Object.entries(files).flatMap(([path, text]) => (text === null ? [] : [[path, text]])),
  );

/** One task and its reply, with the files it changes: null removes one. */
function run(task: string, copyId: string | undefined, before: Files, after: Files): ChatMessage[] {
  const edits = Object.entries(after).map(([path, text]) => ({
    id: `${task}:${path}`,
    path,
    oldText: (Object.hasOwn(before, path) && before[path]) || "",
    newText: text ?? "",
    description: task,
    status: "pending" as const,
    ...(text === null ? { deleted: true } : {}),
    ...(copyId ? { copyId } : {}),
  }));
  const base = { createdAt: 1, runId: `u_${task}`, ...(copyId ? { copyId } : {}) };
  return [
    { ...base, id: `u_${task}`, role: "user", content: task },
    { ...base, id: `a_${task}`, role: "assistant", content: "Done.", edits },
  ];
}
const copy = (id: string, label: string, task?: string): RunCopy => ({
  id,
  label,
  createdAt: 1,
  ...(task ? { task } : {}),
});

test("applying a copy leaves one that has nothing to do with it waiting", () => {
  const files = { "a.ts": "a\n", "b.ts": "b\n" };
  const messages = [
    ...run("First", "cp_a", files, { "a.ts": "A\n" }),
    ...run("Second", "cp_b", files, { "b.ts": "B\n" }),
  ];
  const chat = { messages, files, copies: [copy("cp_a", "First"), copy("cp_b", "Second")] };
  const kept = keepSet({ ...chat, activeCopyId: "cp_b" });
  assert.deepEqual(
    kept.apply.map((row) => row.id),
    ["Second:b.ts"],
  );
  assert.deepEqual([kept.drops, kept.rejectIds], [[], []]);
  assert.equal(dropNote({ ...chat, activeCopyId: "cp_b" }), null);
  assert.equal(appliesAlone({ ...chat, activeCopyId: null }, "cp_a"), true);
  // One change alone, on a copy or on none.
  for (const id of ["cp_a", undefined]) {
    const alone = { ...chat, messages: run("First", id, files, { "a.ts": "A\n" }) };
    assert.deepEqual(keepSet({ ...alone, activeCopyId: null }).rejectIds, []);
  }
});

test("a copy goes only when nothing of it is left to put in beside the one that is applied", () => {
  const files = { "a.ts": "1\n2\n3\n4\n5\n", "b.ts": "b\n" };
  const change = (from: string, to: string) => files["a.ts"].replace(from, to);
  const same = { "a.ts": change("1", "one") };
  const cases: Array<[what: string, goes: boolean, kept: Files, other: Files, now?: Files]> = [
    ["another change to the same line", true, same, { "a.ts": change("1", "uno") }],
    ["the same change", true, same, same],
    ["a change to other lines", false, same, { "a.ts": change("5", "five") }],
    [
      "the same line, and others",
      false,
      same,
      { "a.ts": change("1\n2\n3\n4\n5", "uno\n2\n3\n4\nfive") },
    ],
    ["the same line, and another file", false, same, { "a.ts": change("1", "uno"), "b.ts": "B\n" }],
    [
      "the same line, and a lesson",
      true,
      same,
      { "a.ts": change("1", "uno"), [LESSONS_PATH]: "- x\n" },
    ],
    ["only a lesson", false, same, { [LESSONS_PATH]: "- x\n" }],
    ["the same new file with another text", true, { "new.ts": "x\n" }, { "new.ts": "y\n" }],
    ["the same new file", true, { "new.ts": "" }, { "new.ts": "" }],
    ["the same, named as every object's part", true, { constructor: "" }, { constructor: "" }],
    ["a change to a file that is removed", true, { "a.ts": null }, { "a.ts": change("1", "uno") }],
    ["the removal of a file that is changed", true, same, { "a.ts": null }],
    ["the same removal", true, { "a.ts": null }, { "a.ts": null }],
    ["the removal of another file", false, same, { "b.ts": null }],
    // Nothing of it could go in before either, so that is the person's doing, and they are asked.
    [
      "lines that were typed over",
      false,
      { "b.ts": "B\n" },
      same,
      { ...files, "a.ts": change("1", "typed") },
    ],
    [
      "lines that were typed over too",
      false,
      same,
      same,
      { ...files, "a.ts": change("1", "typed") },
    ],
  ];
  for (const [what, goes, kept, other, now = files] of cases) {
    const copies = [copy("cp_a", "Other"), copy("cp_b", "Kept")];
    // On a copy or on none: a change that waited when the first copy was made has no id after an Undo.
    for (const id of ["cp_a", undefined]) {
      const messages = [...run("Other", id, files, other), ...run("Kept", "cp_b", files, kept)];
      const chat = { messages, copies, files: asFiles(now), activeCopyId: "cp_b" };
      assert.equal(keepSet(chat).drops.length, goes ? 1 : 0, what);
      assert.equal(keepSet(chat).rejectIds.length, goes ? Object.keys(other).length : 0, what);
      const note = goes ? "Drops “Other”, which changes the same lines" : null;
      assert.equal(dropNote(chat), note, what);
      assert.equal(appliesAlone(chat, "cp_b"), !goes, what);
    }
  }
});

test("of several edits to one file the last counts, which holds those before it", () => {
  const files = { "a.ts": "1\n2\n3\n" };
  const other = (task: string, text: string) => run(task, "cp_a", files, { "a.ts": text });
  const chat = {
    // The follow-up took the change to the third line back.
    messages: [
      ...other("Other", "uno\n2\ntres\n"),
      ...other("Only the first", "uno\n2\n3\n"),
      ...run("Kept", "cp_b", files, { "a.ts": "one\n2\n3\n" }),
    ],
    copies: [copy("cp_a", "Other"), copy("cp_b", "Kept")],
    files,
    activeCopyId: "cp_b",
  };
  assert.deepEqual(keepSet(chat).rejectIds, ["Other:a.ts", "Only the first:a.ts"]);
  assert.equal(dropNote(chat), "Drops “Other + 1 more”, which changes the same lines");
});

test("another answer to the same task goes, whatever it changed", () => {
  const files = { "a.ts": "a\n", "b.ts": "b\n", "c.ts": "c\n" };
  const answer = (n: number, path: string) =>
    run(`Fix it ${n}`, `cp_${n}`, files, { [path]: "fixed\n" });
  const copies = [
    copy("cp_1", "Attempt 1", "best_1"),
    copy("cp_2", "Attempt 2", "best_1"),
    copy("cp_3", "Attempt 1", "best_2"),
    copy("cp_4", "Something else"),
  ];
  const chat = {
    messages: [answer(1, "a.ts"), answer(2, "b.ts"), answer(3, "c.ts"), answer(4, "d.ts")].flat(),
    copies,
    files,
  };
  const goes = (activeCopyId: string) =>
    keepSet({ ...chat, activeCopyId }).drops.map((drop) => drop.id);
  assert.deepEqual(goes("cp_2"), ["cp_1"]);
  assert.deepEqual(goes("cp_1"), ["cp_2"]);
  assert.deepEqual(goes("cp_3"), []);
  assert.deepEqual(goes("cp_4"), []);
  assert.equal(
    dropNote({ ...chat, activeCopyId: "cp_2" }),
    "Drops “Attempt 1”, another answer to this task",
  );
  // Only what the app noted about an answer is left, so that applying it chooses none.
  const noted = run("Fix it 1", "cp_1", files, { [LESSONS_PATH]: "- x\n" });
  const lesson = { ...chat, messages: [...noted, ...answer(2, "b.ts")], activeCopyId: "cp_1" };
  assert.deepEqual([keepSet(lesson).apply.length, keepSet(lesson).drops], [1, []]);
});

test("a copy is named by its label, and says how many more tasks have a change on it", () => {
  const files = { "a.ts": "a\n" };
  const on = (task: string, id?: string) => run(task, id, files, { [`${task}.ts`]: "x\n" });
  const copies = [copy("cp_a", "Fix the login")];
  const name = (messages: ChatMessage[], id: string | null) => copyName({ messages, copies }, id);
  assert.equal(name(on("Fix the login", "cp_a"), "cp_a"), "Fix the login");
  assert.equal(
    name([...on("One", "cp_a"), ...on("Two", "cp_a")], "cp_a"),
    "Fix the login + 1 more",
  );
  // No copy yet: what was asked for first.
  const three = [...on("One"), ...on("Two"), ...on("Three")];
  assert.equal(name(three, null), "One + 2 more");
  assert.equal(name([], null), "Composer");
  // Its label is gone: named after its own task, not after the change that is on no copy.
  assert.equal(name([...on("One"), ...on("Two", "cp_gone")], "cp_gone"), "Two");
  // Two tasks on one copy: applying it is about both.
  assert.equal(
    appliesAlone({ messages: on("One"), copies, files, activeCopyId: null }, null),
    true,
  );
  assert.equal(appliesAlone({ messages: three, copies, files, activeCopyId: null }, null), false);
});

test("the same task sent again gets a number while the first still waits", () => {
  const files = { "a.ts": "a\n" };
  const messages = ["1", "2"].flatMap((n) => run(n, `cp_${n}`, files, { "a.ts": `${n}\n` }));
  const copies = [copy("cp_0", "Look"), copy("cp_1", "Fix it"), copy("cp_2", "Fix it (2)")];
  assert.equal(newLabel("Fix  it", { messages, copies }), "Fix it (3)");
  assert.equal(newLabel("Look", { messages, copies }), "Look");
});

test("several that go are named, up to three", () => {
  const files = { "a.ts": "a\n" };
  const note = (n: number) => {
    const names = Array.from({ length: n }, (_, i) => `${i + 1}`);
    const messages = [...names, "Kept"].flatMap((name) =>
      run(name, `cp_${name}`, files, { "a.ts": `${name}\n` }),
    );
    const copies = names.map((name) => copy(`cp_${name}`, name));
    return dropNote({ messages, copies, files, activeCopyId: "cp_Kept" });
  };
  assert.equal(note(0), null);
  assert.equal(note(2), "Drops “1” and “2”");
  assert.equal(note(3), "Drops “1”, “2” and “3”");
  assert.equal(note(5), "Drops “1”, “2” and 3 more");
});

test("a copy whose change waits is saved, however many came after it", () => {
  const files = { "a.ts": "a\n" };
  const copies = Array.from({ length: 9 }, (_, i) => copy(`cp_${i}`, `${i}`));
  const messages = run("First", "cp_0", files, { "a.ts": "A\n" });
  const kept = copiesToKeep(copies, messages).map((row) => row.label);
  assert.deepEqual(kept, ["0", "3", "4", "5", "6", "7", "8"]);
  assert.equal(copiesToKeep(copies, []).length, 6);
});

test("copy labels stay short", () => {
  assert.equal(copyLabel("Fix the off-by-one"), "Fix the off-by-one");
  assert.equal(copyLabel("x".repeat(80)).length, 42);
});

test("runs asked for in the same words are told apart, as in the review strip", () => {
  const run = (id: string, title: string, startedAt: number, copyId: string | null = null) => ({
    id,
    title,
    more: 0,
    startedAt,
    copyId,
  });
  const named = (runs: Array<ReturnType<typeof run>>, copies: Array<[string, string]> = []) =>
    Object.fromEntries(
      runNames(
        runs,
        copies.map(([id, label]) => ({ id, label })),
      ),
    );
  // Together on one copy.
  assert.deepEqual(named([run("c", "Fix it", 3), run("b", "Other", 2), run("a", "Fix it", 1)]), {
    a: "Fix it",
    b: "Other",
    c: "Fix it (2)",
  });
  // Each on its own: the first one is applied, and the second is called what it was.
  const copies: Array<[string, string]> = [["c2", "Fix it (2)"]];
  assert.deepEqual(named([run("b", "Fix it", 2, "c2"), run("d", "New", 4, "c4")], copies), {
    b: "Fix it (2)",
    d: "New",
  });
  // Its number, then what else is in it.
  assert.deepEqual(named([run("a", "Fix it", 1), { ...run("b", "Fix it", 2), more: 2 }]), {
    a: "Fix it",
    b: "Fix it (2) + 2 more",
  });
  // A long one is cut short, so that its number is seen.
  const long = "Make the header stick to the top of the page while it scrolls ".repeat(3);
  const [first, second] = Object.values(named([run("a", long, 1), run("b", long, 2)]));
  assert.ok(first!.length < 80 && second === `${first} (2)`, `${first} / ${second}`);
});

test("work on a copy is what the agent does for that change, not for one beside it", () => {
  const messages = [
    { id: "a_1", copyId: "copy_1" },
    { id: "a_2", copyId: "copy_1", atWork: true as const },
    { id: "a_3", atWork: true as const },
  ];
  const at = (edits: Array<{ copyId?: string }>) => workOnCopy(messages, edits).map((m) => m.id);
  assert.deepEqual(at([{ copyId: "copy_1" }]), ["a_2"]);
  assert.deepEqual(at([{ copyId: "copy_2" }]), []);
  assert.deepEqual(at([{}]), ["a_3"], "a change made before there were copies");
  assert.deepEqual(at([]), [], "nothing waits");
});
