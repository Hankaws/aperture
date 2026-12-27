import assert from "node:assert/strict";
import test from "node:test";
import { rankMemory, retrieveMemory, selectMemory } from "./memory-retrieval.ts";
import { activeContext, CONTEXT_LIMIT, type MemoryNote } from "./project-memory.ts";

function note(text: string, kind: MemoryNote["kind"] = "Solution", enabled = true): MemoryNote {
  return { id: crypto.randomUUID(), text, kind, enabled };
}

test("ranks relevant enabled notes without mutating input", () => {
  const unrelated = note("Fix timezone");
  const relevant = note("Repair database migration");
  const disabled = note("database migration repair", "Solution", false);
  const notes = [unrelated, relevant, disabled];
  assert.deepEqual(rankMemory(notes, "Database migration"), [relevant, unrelated]);
  assert.deepEqual(notes, [unrelated, relevant, disabled]);
});

test("preserves conventions within a constrained budget", () => {
  const convention = note("Use UTC", "Convention");
  const solution = note("database ".repeat(60));
  const result = retrieveMemory([solution, convention], "database", 100);
  assert.match(result, /Use UTC/);
  assert.doesNotMatch(result, /database/);
});

test("enforces hard context cap and excludes disabled notes", () => {
  const notes = Array.from({ length: 24 }, () => note("database ".repeat(80)));
  notes.push(note("disabled marker", "Decision", false));
  const result = retrieveMemory(notes, "database", 10000);
  assert.ok(result.length <= CONTEXT_LIMIT);
  assert.doesNotMatch(result, /disabled marker/);
  assert.equal(retrieveMemory(notes, "database", 0), "");
  assert.equal(retrieveMemory(notes, "database", NaN), "");
});

const first = (notes: MemoryNote[], task: string) => rankMemory(notes, task)[0]?.text;

test("other forms of a word match, and a rare word says more than a common one", () => {
  const notes = [
    note("Invoice totals: round the tax per line, then add the lines up."),
    note("Every invoice page shows the invoice number at the top."),
    note("An invoice is sent from the invoice page."),
  ];
  // "rounding", "taxes" and "adds" were no match for "round", "tax" and "add".
  assert.equal(first(notes, "rounding taxes adds up wrong"), notes[0]!.text);
  assert.equal(first(notes, "wrong number on the invoice"), notes[1]!.text);
});

test("a note in another language is found, also where words are not set apart by spaces", () => {
  const thai = note("เก็บเวลาเป็น UTC แล้วแปลงตอนแสดงผล");
  const german = note("Überträge werden pro Zeile gerundet.");
  const notes = [thai, german, note("Use the shared button."), note("Ask before a new package.")];
  assert.equal(first(notes, "แสดงเวลาผิด"), thai.text);
  assert.equal(first(notes, "Überträge falsch"), german.text);
});

test("a solution that fits the task is not crowded out by decisions about other things", () => {
  const decisions = Array.from({ length: 40 }, (_, i) =>
    note(`Decision ${i}: ${"keep the header as it is. ".repeat(5)}`, "Decision"),
  );
  const fix = note("Uploads over 5 MB failed. Send them in parts.");
  const { context, noteIds } = selectMemory([fix, ...decisions], "a 20 MB upload fails");
  assert.ok(noteIds.includes(fix.id));
  assert.ok(noteIds.length > 20 && context.length > CONTEXT_LIMIT - 200);
  assert.ok(context.length <= CONTEXT_LIMIT);
});

test("what is counted is the length of what is sent", () => {
  const notes = Array.from({ length: 30 }, (_, i) =>
    note(`Say "${i}"\n${"\\".repeat(i)}`, i % 2 ? "Decision" : "Failure"),
  );
  for (const limit of [1, 60, 200, 999, 1500]) {
    const { context, noteIds } = selectMemory(notes, "nothing in common", limit);
    assert.ok(context.length <= limit);
    const left = notes.filter(({ id }) => !noteIds.includes(id));
    const sent = notes.filter(({ id }) => noteIds.includes(id));
    for (const more of left) assert.ok(activeContext([...sent, more]).length > limit);
  }
});

test("notes that say as little about the task: decisions and conventions first, then the newest", () => {
  const notes = [
    note("Old fix"),
    note("Old rule", "Convention"),
    note("New rule", "Decision"),
    note("New fix"),
  ];
  assert.deepEqual(
    rankMemory(notes, "something else").map(({ text }) => text),
    ["New rule", "Old rule", "New fix", "Old fix"],
  );
});

test("a note that names a file of the task is chosen; files are looked for only when notes do not fit", () => {
  const named = note("src/lib/tax.ts — Add up first, then divide.");
  const near = note("src/lib/tax.tsx — Another file with a longer name.");
  const others = Array.from({ length: 60 }, (_, i) => note(`Fix ${i}: ${"other ".repeat(20)}`));
  let asked = 0;
  const task = { text: "the sum is off by one", files: () => (asked++, ["src/lib/tax.ts"]) };
  const { noteIds } = selectMemory([named, near, ...others], task);
  assert.ok(noteIds.includes(named.id));
  assert.ok(!noteIds.includes(near.id));
  assert.equal(noteIds[0], named.id);
  assert.equal(asked, 1);
  assert.equal(selectMemory([named, near], task).noteIds.length, 2);
  assert.equal(asked, 1);
  // A folder counts for everything in it.
  const folder = { text: "tidy up", files: () => ["src/lib"] };
  assert.ok(selectMemory([named, ...others], folder).noteIds.includes(named.id));
  // Named after a file of the same name in a folder.
  const root = note("shop/package.json has no versions of its own: package.json pins them.");
  const rootFile = { text: "tidy up", files: () => ["package.json"] };
  assert.equal(selectMemory([root, ...others], rootFile).noteIds[0], root.id);
});

test("a tight memory budget favors the file being edited over similarly named backups", () => {
  const task = { text: "", files: () => ["src/lib/tax.ts"] };
  for (const path of [
    "./src/lib/tax.ts",
    ".\\src\\lib\\tax.ts",
    "src/lib/tax.ts:42",
    "src/lib/tax.ts.",
  ]) {
    const relevant = note("Edit " + path);
    const newer = [
      "src/lib/tax.ts.bak",
      "old/src/lib/tax.ts",
      "old\\src\\lib\\tax.ts",
      "src/lib/tax.tsx",
    ].map((p) => note(p));
    const room = Math.max(...[relevant, ...newer].map((n) => activeContext([n]).length));
    assert.deepEqual(selectMemory([relevant, ...newer], task, room).noteIds, [relevant.id], path);
  }
});

test("file references respect path boundaries and keep folder matches", () => {
  const task = { text: "", files: () => ["src/lib"] };
  const relevant = note("See ./src/lib/math.ts");
  const others = [
    note("src/library"),
    note("src/lib.old"),
    note("old/./src/lib/math.ts"),
    note("ésrc/lib"),
  ];
  assert.equal(rankMemory([relevant, ...others], task)[0], relevant);
});

test("the receipt reconstructs the exact redacted context across budgets", () => {
  const notes = [
    note('Use "quotes" and\nnewlines'),
    note("Never include this", "Decision", false),
    note("Keep braces },{ and brackets []", "Convention"),
    note("Bearer abcdefghijklmnopqrstuvwxyz123456789"),
  ];
  for (const limit of [0, 70, 150, CONTEXT_LIMIT]) {
    const { context, noteIds } = selectMemory(notes, "quotes", limit);
    const sent = noteIds.map((id) => notes.find((n) => n.id === id)!);
    assert.equal(context, activeContext(sent));
    assert.ok(context.length <= limit);
    assert.ok(!noteIds.includes(notes[1].id));
  }
});
