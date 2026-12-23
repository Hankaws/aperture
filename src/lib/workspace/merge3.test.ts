import { test } from "node:test";
import assert from "node:assert/strict";
import { changesIn, mergeLines, mergeThree, placesOf, withChanges } from "./merge3.ts";

const BASE = ["a", "b", "c", "d", "e", "f"].join("\n");

function lines(...xs: string[]) {
  return xs.join("\n");
}

test("nothing changed on one side: the other side wins", () => {
  assert.deepEqual(mergeThree(BASE, BASE, "x"), { ok: true, text: "x" });
  assert.deepEqual(mergeThree(BASE, "y", BASE), { ok: true, text: "y" });
  assert.deepEqual(mergeThree(BASE, "z", "z"), { ok: true, text: "z" });
});

test("changes to different lines both survive", () => {
  const ours = lines("a", "B", "c", "d", "e", "f");
  const theirs = lines("a", "b", "c", "d", "E", "f");
  assert.deepEqual(mergeThree(BASE, ours, theirs), {
    ok: true,
    text: lines("a", "B", "c", "d", "E", "f"),
  });
});

test("an insert on one side and a deletion elsewhere on the other", () => {
  const ours = lines("a", "b", "new", "c", "d", "e", "f");
  const theirs = lines("a", "b", "c", "d", "f");
  assert.deepEqual(mergeThree(BASE, ours, theirs), {
    ok: true,
    text: lines("a", "b", "new", "c", "d", "f"),
  });
});

test("changes to the same line are a conflict", () => {
  assert.deepEqual(
    mergeThree(BASE, lines("a", "X", "c", "d", "e", "f"), lines("a", "Y", "c", "d", "e", "f")),
    { ok: false },
  );
});

test("two inserts at the same spot are a conflict: their order would be a guess", () => {
  assert.deepEqual(
    mergeThree(
      BASE,
      lines("a", "one", "b", "c", "d", "e", "f"),
      lines("a", "two", "b", "c", "d", "e", "f"),
    ),
    { ok: false },
  );
});

test("an insert inside a range the other side replaced is a conflict", () => {
  const ours = lines("a", "b", "c", "mine", "d", "e", "f");
  const theirs = lines("a", "b", "CD", "e", "f");
  assert.deepEqual(mergeThree(BASE, ours, theirs), { ok: false });
});

test("an insert between two lines the other side rewrote is a conflict: its place would be a guess", () => {
  const ours = lines("a", "b", "mine", "c", "d", "e", "f");
  const theirs = lines("a", "B", "C", "d", "e", "f");
  assert.deepEqual(mergeThree(BASE, ours, theirs), { ok: false });
  assert.deepEqual(mergeThree(BASE, theirs, ours), { ok: false });
});

test("the same change on both sides is kept once", () => {
  const both = lines("a", "b", "C", "d", "e", "f", "g");
  const ours = lines("a", "b", "C", "d", "e", "f");
  assert.deepEqual(mergeThree(BASE, ours, both), { ok: true, text: both });
});

test("adjacent but separate edits merge", () => {
  const ours = lines("A", "b", "c", "d", "e", "f");
  const theirs = lines("a", "B", "c", "d", "e", "f");
  assert.deepEqual(mergeThree(BASE, ours, theirs), {
    ok: true,
    text: lines("A", "B", "c", "d", "e", "f"),
  });
});

test("a realistic edit: the person added an import while the run fixed a function", () => {
  const base = 'import { a } from "./a";\n\nexport function f(x: number) {\n  return x + 1;\n}\n';
  const ours =
    'import { a } from "./a";\nimport { b } from "./b";\n\nexport function f(x: number) {\n  return x + 1;\n}\n';
  const theirs = 'import { a } from "./a";\n\nexport function f(x: number) {\n  return x - 1;\n}\n';
  assert.deepEqual(mergeThree(base, ours, theirs), {
    ok: true,
    text: 'import { a } from "./a";\nimport { b } from "./b";\n\nexport function f(x: number) {\n  return x - 1;\n}\n',
  });
});

test("a clash is named by its line in the file as it is now, with both versions", () => {
  const ours = lines("typed", "a", "b", "C", "d", "e", "f");
  const theirs = lines("a", "b", "see", "d", "E", "f");
  const merged = mergeLines(BASE, ours, theirs)!;
  assert.deepEqual(merged.clashes, [{ line: 4, ours: ["C"], theirs: ["see"] }]);
  // What does not clash is in the text whichever side is picked.
  assert.equal(
    merged.text((clash) => clash.ours),
    lines("typed", "a", "b", "C", "d", "E", "f"),
  );
  assert.equal(
    merged.text((clash) => clash.theirs),
    lines("typed", "a", "b", "see", "d", "E", "f"),
  );
});

test("a line typed among lines the other side rewrote clashes alone", () => {
  const ours = lines("a", "b", "c, typed", "d", "e", "f");
  const theirs = lines("a", "B", "C", "D", "e", "f");
  const merged = mergeLines(BASE, ours, theirs)!;
  assert.deepEqual(merged.clashes, [{ line: 3, ours: ["c, typed"], theirs: ["C"] }]);
  assert.equal(
    merged.text((clash) => clash.ours),
    lines("a", "B", "c, typed", "D", "e", "f"),
  );
});

test("clashes on neighbouring lines are one place", () => {
  const ours = lines("a", "1", "2", "d", "e", "f");
  const theirs = lines("a", "B", "C", "d", "e", "f");
  assert.deepEqual(mergeLines(BASE, ours, theirs)!.clashes, [
    { line: 2, ours: ["1", "2"], theirs: ["B", "C"] },
  ]);
});

test("a line both wrote is no conflict when one of them wrote on after it", () => {
  const ours = lines("a", "both", "b", "c", "d", "e", "f");
  const theirs = lines("a", "both", "more", "b", "c", "d", "e", "f");
  assert.deepEqual(mergeThree(BASE, ours, theirs), { ok: true, text: theirs });
  assert.deepEqual(mergeThree(BASE, theirs, ours), { ok: true, text: theirs });
  const other = lines("a", "both", "else", "b", "c", "d", "e", "f");
  assert.deepEqual(mergeThree(BASE, theirs, other), { ok: false }, "both wrote on");
});

test("a line one side removed and the other changed is a conflict", () => {
  const removed = lines("a", "b", "d", "e", "f");
  const changed = lines("a", "b", "C", "d", "e", "f");
  assert.deepEqual(mergeThree(BASE, removed, changed), { ok: false });
  assert.deepEqual(mergeThree(BASE, changed, removed), { ok: false });
});

test("a long file merges when little of it changed, and is not guessed at when all of it did", () => {
  const base = Array.from({ length: 20_000 }, (_, i) => (i % 7 === 0 ? "}" : `line ${i}`));
  /** Replaces, from the end, `count` lines at `at` by `next`. */
  const having = (...changes: Array<[at: number, count: number, ...next: string[]]>) => {
    const out = [...base];
    for (const [at, count, ...next] of changes) out.splice(at, count, ...next);
    return out.join("\n");
  };
  const typed: [number, number, string] = [5, 1, "typed at the top"];
  const typedBelow: [number, number, string] = [19_990, 0, "typed at the end"];
  const changed: [number, number, string] = [15_000, 3, "one for three"];
  assert.deepEqual(mergeThree(base.join("\n"), having(typedBelow, typed), having(changed)), {
    ok: true,
    text: having(typedBelow, changed, typed),
  });
  const other = base.map((_, i) => `rewritten ${i}`).join("\n");
  assert.deepEqual(mergeThree(base.join("\n"), having(typed), other), { ok: false });
});

test("the lines a text changed in another give that text back", () => {
  const next = lines("start", "a", "c", "D", "D2", "e", "f", "");
  assert.deepEqual(changesIn(BASE, next), [
    { start: 0, end: 0, lines: ["start"] },
    { start: 1, end: 2, lines: [] },
    { start: 3, end: 4, lines: ["D", "D2"] },
    { start: 6, end: 6, lines: [""] },
  ]);
  for (const text of [next, BASE, "", "one line", lines("f", "e", "d", "c", "b", "a")])
    assert.equal(withChanges(BASE, changesIn(BASE, text)!), text);
  // Too much differs to tell what is what.
  const long = (word: string) => Array.from({ length: 3000 }, (_, i) => `${word} ${i}`).join("\n");
  assert.equal(changesIn(long("one"), long("other")), null);
});

test("places are named by line, a run of lines as a range, and only the first three", () => {
  const at = (line: number, count = 1) => ({
    ...{ line, ours: Array<string>(count).fill("x"), theirs: [] },
  });
  assert.equal(placesOf([at(4)]), "line 4");
  assert.equal(placesOf([at(4, 3)]), "lines 4–6");
  assert.equal(placesOf([at(1), at(4, 3)]), "lines 1, 4–6");
  assert.equal(placesOf([at(1), at(4), at(7), at(9)]), "lines 1, 4, 7 and 1 more place");
  assert.equal(placesOf([1, 2, 3, 4, 5].map((i) => at(i * 3))), "lines 3, 6, 9 and 2 more places");
});
